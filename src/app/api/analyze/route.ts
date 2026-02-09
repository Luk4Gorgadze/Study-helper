import { GoogleGenerativeAI } from "@google/generative-ai";
import { NextRequest, NextResponse } from "next/server";

const apiKey = process.env.GEMINI_API_KEY || "";
const genAI = new GoogleGenerativeAI(apiKey);

// Retry logic with exponential backoff
async function withRetry<T>(
    fn: () => Promise<T>,
    maxRetries: number = 3,
    baseDelay: number = 100
): Promise<T> {
    let lastError: Error | null = null;

    for (let attempt = 0; attempt < maxRetries; attempt++) {
        try {
            return await fn();
        } catch (error) {
            lastError = error instanceof Error ? error : new Error(String(error));

            // Check if it's a rate limit error (429)
            if (lastError.message.includes("429") || lastError.message.includes("Resource exhausted")) {
                const delay = baseDelay * Math.pow(2, attempt); // Exponential backoff
                console.log(`Rate limited, retrying in ${delay}ms (attempt ${attempt + 1}/${maxRetries})`);
                await new Promise(resolve => setTimeout(resolve, delay));
            } else {
                // For other errors, throw immediately
                throw lastError;
            }
        }
    }

    throw lastError;
}

export async function POST(request: NextRequest) {
    try {
        const formData = await request.formData();
        const imageData = formData.get("image") as string;
        const pageNumber = formData.get("pageNumber") as string;
        const customContext = formData.get("context") as string || "";

        if (!imageData) {
            return NextResponse.json(
                { error: "No image data provided" },
                { status: 400 }
            );
        }

        if (!apiKey) {
            return NextResponse.json(
                { error: "Gemini API key not configured. Add GEMINI_API_KEY to .env.local" },
                { status: 500 }
            );
        }

        // Use latest stable model with vision
        const model = genAI.getGenerativeModel({ model: "gemini-3-flash-preview" });

        let prompt = `You are a helpful study assistant. Look at this lecture slide and explain it in short, simple plain English.

Guidelines:
1. Start with a brief summary of what this slide covers (1-2 sentences)
2. Explain the main concepts in flowing paragraphs - write naturally, like explaining to a friend
3. Use **bold** for important terms or key concepts
4. Only use bullet points when listing specific items, steps, or comparing multiple things - avoid excessive bullets
5. If there are formulas or technical terms, explain them in simple words

Keep it concise and readable. Prefer short paragraphs over long bullet lists.

This is slide ${pageNumber}.`;

        if (customContext.trim()) {
            prompt += `\n\nAdditional context from the user about this material: "${customContext}"`;
        }

        const base64Data = imageData.replace(/^data:image\/\w+;base64,/, "");

        // Use retry logic for API call
        const text = await withRetry(async () => {
            const result = await model.generateContent([
                prompt,
                {
                    inlineData: {
                        mimeType: "image/png",
                        data: base64Data,
                    },
                },
            ]);

            const response = await result.response;
            return response.text();
        });

        return NextResponse.json({ explanation: text });
    } catch (error) {
        console.error("Gemini API error:", error);
        const errorMessage = error instanceof Error ? error.message : "Unknown error";
        return NextResponse.json(
            { error: `Failed to analyze: ${errorMessage}` },
            { status: 500 }
        );
    }
}
