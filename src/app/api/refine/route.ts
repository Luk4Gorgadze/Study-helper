import OpenAI from "openai";
import { NextRequest, NextResponse } from "next/server";

const apiKey = process.env.OPENAI_API_KEY || "";
const openai = new OpenAI({ apiKey });

// Retry logic with exponential backoff
async function withRetry<T>(
    fn: () => Promise<T>,
    maxRetries: number = 3,
    baseDelay: number = 1000
): Promise<T> {
    let lastError: Error | null = null;

    for (let attempt = 0; attempt < maxRetries; attempt++) {
        try {
            return await fn();
        } catch (error) {
            lastError = error instanceof Error ? error : new Error(String(error));

            // Check if it's a rate limit error (429)
            if (lastError.message.includes("429") || lastError.message.includes("Rate limit")) {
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
        const { text, pageNumber } = await request.json();

        if (!text) {
            return NextResponse.json(
                { error: "No text provided" },
                { status: 400 }
            );
        }

        if (!apiKey) {
            return NextResponse.json(
                { error: "OpenAI API key not configured. Add OPENAI_API_KEY to .env.local" },
                { status: 500 }
            );
        }

        const prompt = `You are a helpful study assistant. The following text is an AI-generated explanation of a lecture slide (page ${pageNumber}).

Guidelines:
1. Keep the main points
2. Explain in very simple and plain english, and explain very very shortly
3. Maintain the markdown formatting (bold, bullets, headers, etc.)
4. Make sure technical terms are well-explained

Original explanation:
${text}

Please provide the refined explanation:`;

        // Use retry logic for API call
        const refinedText = await withRetry(async () => {
            const completion = await openai.chat.completions.create({
                model: "gpt-4o-mini",
                messages: [
                    {
                        role: "system",
                        content: "You are a helpful study assistant"
                    },
                    {
                        role: "user",
                        content: prompt
                    }
                ],
                temperature: 0.7,
                max_tokens: 2000,
            });

            return completion.choices[0]?.message?.content || text;
        });

        return NextResponse.json({ refinedText });
    } catch (error) {
        console.error("OpenAI API error:", error);
        const errorMessage = error instanceof Error ? error.message : "Unknown error";
        return NextResponse.json(
            { error: `Failed to refine: ${errorMessage}` },
            { status: 500 }
        );
    }
}
