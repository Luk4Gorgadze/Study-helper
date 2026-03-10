"use client";

import { useState, useCallback, useRef, useEffect } from "react";
import PDFUploader from "@/components/PDFUploader";
import SplitPDFViewer from "@/components/SplitPDFViewer";
import { PageExplanation } from "@/types";
import { PDFDocument, rgb, StandardFonts } from "pdf-lib";

const delay = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

// Number of parallel workers
const NUM_WORKERS = 10;
const DELAY_BETWEEN_BATCHES = 100; // 1 second delay between batches
const MAX_RETRIES = 3;

export default function Home() {
  const [pdfFile, setPdfFile] = useState<File | null>(null);
  const [numPages, setNumPages] = useState(0);
  const [explanations, setExplanations] = useState<PageExplanation[]>([]);
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [completedPages, setCompletedPages] = useState(0);
  const [analysisComplete, setAnalysisComplete] = useState(false);
  const [pdfjsLib, setPdfjsLib] = useState<typeof import("pdfjs-dist") | null>(null);
  const [customContext, setCustomContext] = useState("");
  const [isGeneratingPDF, setIsGeneratingPDF] = useState(false);
  const [showColorPicker, setShowColorPicker] = useState(false);
  const [pdfAccentColor, setPdfAccentColor] = useState("#6366f1");
  const [pdfBgColor, setPdfBgColor] = useState("#f5f5f8");
  const [gptMode, setGptMode] = useState(false);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  // Convert hex to RGB (0-1 range for pdf-lib)
  const hexToRgb = (hex: string) => {
    const result = /^#?([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})$/i.exec(hex);
    return result ? {
      r: parseInt(result[1], 16) / 255,
      g: parseInt(result[2], 16) / 255,
      b: parseInt(result[3], 16) / 255,
    } : { r: 0.39, g: 0.4, b: 0.95 };
  };

  useEffect(() => {
    import("pdfjs-dist").then((pdfjs) => {
      pdfjs.GlobalWorkerOptions.workerSrc = `//unpkg.com/pdfjs-dist@${pdfjs.version}/build/pdf.worker.min.mjs`;
      setPdfjsLib(pdfjs);
    });
  }, []);

  const handleFileSelect = useCallback((file: File) => {
    setPdfFile(file);
    setExplanations([]);
    setAnalysisComplete(false);
    setCompletedPages(0);
  }, []);

  const handleNumPages = useCallback((pages: number) => {
    setNumPages(pages);
  }, []);

  const convertPageToImage = async (
    pdfDoc: import("pdfjs-dist").PDFDocumentProxy,
    pageNumber: number
  ): Promise<string> => {
    const page = await pdfDoc.getPage(pageNumber);
    const scale = 2;
    const viewport = page.getViewport({ scale });

    const canvas = document.createElement("canvas");
    const context = canvas.getContext("2d");
    canvas.height = viewport.height;
    canvas.width = viewport.width;

    if (!context) throw new Error("Could not get canvas context");

    await page.render({
      canvasContext: context,
      viewport: viewport,
    }).promise;

    return canvas.toDataURL("image/png");
  };

  // Analyze a single page with retry logic
  const analyzeSinglePage = async (
    pdfDoc: import("pdfjs-dist").PDFDocumentProxy,
    pageNumber: number,
    context: string
  ): Promise<PageExplanation> => {
    let lastError: string = "";

    for (let attempt = 0; attempt < MAX_RETRIES; attempt++) {
      try {
        const imageData = await convertPageToImage(pdfDoc, pageNumber);

        const formData = new FormData();
        formData.append("image", imageData);
        formData.append("pageNumber", pageNumber.toString());
        formData.append("context", context);

        const response = await fetch("/api/analyze", {
          method: "POST",
          body: formData,
        });

        const data = await response.json();

        if (data.error) {
          // Check if rate limited
          if (data.error.includes("429") || data.error.includes("Rate") || data.error.includes("exhausted")) {
            lastError = data.error;
            const waitTime = 2000 * Math.pow(2, attempt); // Exponential backoff
            console.log(`Page ${pageNumber}: Rate limited, waiting ${waitTime}ms before retry ${attempt + 1}/${MAX_RETRIES}`);
            await delay(waitTime);
            continue;
          }
          throw new Error(data.error);
        }

        let finalExplanation = data.explanation;

        // If GPT mode is enabled, refine the explanation with OpenAI
        if (gptMode) {
          try {
            const refineResponse = await fetch("/api/refine", {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
              },
              body: JSON.stringify({
                text: data.explanation,
                pageNumber,
              }),
            });

            const refineData = await refineResponse.json();

            if (refineData.error) {
              console.warn(`Page ${pageNumber}: GPT refinement failed, using Gemini output:`, refineData.error);
            } else {
              finalExplanation = refineData.refinedText;
            }
          } catch (refineError) {
            console.warn(`Page ${pageNumber}: GPT refinement error, using Gemini output:`, refineError);
          }
        }

        return {
          pageNumber,
          explanation: finalExplanation,
          isLoading: false,
        };
      } catch (error) {
        lastError = error instanceof Error ? error.message : "Failed to analyze page";

        if (attempt < MAX_RETRIES - 1) {
          const waitTime = 2000 * Math.pow(2, attempt);
          console.log(`Page ${pageNumber}: Error, waiting ${waitTime}ms before retry ${attempt + 1}/${MAX_RETRIES}`);
          await delay(waitTime);
        }
      }
    }

    return {
      pageNumber,
      explanation: "",
      error: `Failed after ${MAX_RETRIES} retries: ${lastError}`,
      isLoading: false,
    };
  };

  const analyzePages = async () => {
    if (!pdfFile || numPages === 0 || !pdfjsLib) return;

    setIsAnalyzing(true);
    setAnalysisComplete(false);
    setCompletedPages(0);

    // Initialize all pages as loading
    const initialExplanations: PageExplanation[] = Array.from({ length: numPages }, (_, i) => ({
      pageNumber: i + 1,
      explanation: "",
      isLoading: true,
    }));
    setExplanations(initialExplanations);

    try {
      const fileUrl = URL.createObjectURL(pdfFile);
      const pdfDoc = await pdfjsLib.getDocument(fileUrl).promise;

      // Create array of page numbers
      const pageNumbers = Array.from({ length: numPages }, (_, i) => i + 1);

      // Process pages in batches using workers
      const processInBatches = async () => {
        let completed = 0;

        // Process in chunks of NUM_WORKERS
        for (let i = 0; i < pageNumbers.length; i += NUM_WORKERS) {
          const batch = pageNumbers.slice(i, i + NUM_WORKERS);

          // Process batch in parallel
          const batchPromises = batch.map(async (pageNum) => {
            const result = await analyzeSinglePage(pdfDoc, pageNum, customContext);

            // Update state immediately when each page completes
            setExplanations(prev => {
              const updated = prev.filter(e => e.pageNumber !== pageNum);
              return [...updated, result].sort((a, b) => a.pageNumber - b.pageNumber);
            });

            completed++;
            setCompletedPages(completed);

            return result;
          });

          await Promise.all(batchPromises);

          // Small delay between batches to avoid rate limits
          if (i + NUM_WORKERS < pageNumbers.length) {
            await delay(DELAY_BETWEEN_BATCHES);
          }
        }
      };

      await processInBatches();
      URL.revokeObjectURL(fileUrl);
    } catch (error) {
      console.error("PDF loading error:", error);
    }

    setIsAnalyzing(false);
    setAnalysisComplete(true);
  };

  const generateExplanationPDF = async () => {
    if (explanations.length === 0) return;

    setIsGeneratingPDF(true);

    try {
      const pdfDoc = await PDFDocument.create();
      const regularFont = await pdfDoc.embedFont(StandardFonts.Helvetica);
      const boldFont = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
      const italicFont = await pdfDoc.embedFont(StandardFonts.HelveticaOblique);
      const boldItalicFont = await pdfDoc.embedFont(StandardFonts.HelveticaBoldOblique);

      const pageWidth = 612;
      const pageHeight = 792;
      const margin = 50;
      const contentWidth = pageWidth - margin * 2;

      const bodySize = 11;
      const h1Size = 16;
      const h2Size = 14;
      const h3Size = 12;
      const lineHeight = 18;
      const paragraphSpacing = 12;

      // Colors from user selection
      const accentRgb = hexToRgb(pdfAccentColor);
      const bgRgb = hexToRgb(pdfBgColor);

      const primaryColor = rgb(accentRgb.r, accentRgb.g, accentRgb.b);
      const headingColor = rgb(0.15, 0.15, 0.18);
      const textColor = rgb(0.25, 0.25, 0.28);
      const mutedColor = rgb(0.44, 0.44, 0.48);
      const bulletColor = rgb(accentRgb.r, accentRgb.g, accentRgb.b);
      const accentBg = rgb(bgRgb.r, bgRgb.g, bgRgb.b);
      // Slightly darker version of bg for code blocks
      const codeBg = rgb(
        Math.max(0, bgRgb.r - 0.03),
        Math.max(0, bgRgb.g - 0.03),
        Math.max(0, bgRgb.b - 0.03)
      );

      // Sanitize text for PDF (remove non-ASCII chars, keep structure)
      const sanitize = (text: string, preserveSpaces = false) => {
        const cleaned = text.replace(/[^\x20-\x7E\n]/g, " ");
        return preserveSpaces ? cleaned : cleaned.trim();
      };

      // Text segment with formatting
      interface TextSegment {
        text: string;
        bold: boolean;
        italic: boolean;
        code: boolean;
      }

      // Parse inline markdown formatting (bold, italic, code) - handles multi-word formatting
      const parseInlineFormatting = (text: string): TextSegment[] => {
        const segments: TextSegment[] = [];
        let remaining = text;

        while (remaining.length > 0) {
          // Check for inline code
          const codeMatch = remaining.match(/^`([^`]+)`/);
          if (codeMatch) {
            segments.push({ text: codeMatch[1], bold: false, italic: false, code: true });
            remaining = remaining.slice(codeMatch[0].length);
            continue;
          }

          // Check for bold+italic (***text***)
          const boldItalicMatch = remaining.match(/^\*\*\*(.+?)\*\*\*/);
          if (boldItalicMatch) {
            segments.push({ text: boldItalicMatch[1], bold: true, italic: true, code: false });
            remaining = remaining.slice(boldItalicMatch[0].length);
            continue;
          }

          // Check for bold (**text**) - use non-greedy match to handle multiple bold sections
          const boldMatch = remaining.match(/^\*\*(.+?)\*\*/);
          if (boldMatch) {
            segments.push({ text: boldMatch[1], bold: true, italic: false, code: false });
            remaining = remaining.slice(boldMatch[0].length);
            continue;
          }

          // Check for italic (*text*) - but not if it's part of **
          const italicMatch = remaining.match(/^\*([^*]+)\*/);
          if (italicMatch) {
            segments.push({ text: italicMatch[1], bold: false, italic: true, code: false });
            remaining = remaining.slice(italicMatch[0].length);
            continue;
          }

          // Find next potential markdown marker
          const nextSpecial = remaining.search(/[`*]/);
          if (nextSpecial === -1) {
            segments.push({ text: remaining, bold: false, italic: false, code: false });
            break;
          } else if (nextSpecial === 0) {
            // Unmatched special char, treat as regular text
            segments.push({ text: remaining[0], bold: false, italic: false, code: false });
            remaining = remaining.slice(1);
          } else {
            segments.push({ text: remaining.slice(0, nextSpecial), bold: false, italic: false, code: false });
            remaining = remaining.slice(nextSpecial);
          }
        }

        return segments;
      };

      // Get font for segment
      const getFont = (segment: TextSegment) => {
        if (segment.bold && segment.italic) return boldItalicFont;
        if (segment.bold) return boldFont;
        if (segment.italic) return italicFont;
        return regularFont;
      };

      // Measure text width with mixed formatting
      const measureSegments = (segments: TextSegment[], size: number): number => {
        return segments.reduce((width, seg) => {
          const font = getFont(seg);
          try {
            const text = seg.text.trim() === "" ? seg.text : sanitize(seg.text, true);
            return width + font.widthOfTextAtSize(text, size);
          } catch {
            return width;
          }
        }, 0);
      };

      // Word wrap with inline formatting preserved
      const wrapFormattedText = (text: string, maxWidth: number, size: number): TextSegment[][] => {
        // FIRST: Parse the entire line for formatting
        const allSegments = parseInlineFormatting(text);

        // THEN: Split segments into word-sized pieces for wrapping
        const wordSegments: TextSegment[][] = []; // Each entry is segments for one "word"

        for (const segment of allSegments) {
          // Split this segment's text by spaces
          const parts = segment.text.split(/(\s+)/);

          for (const part of parts) {
            if (!part) continue;

            if (part.trim() === "") {
              // It's whitespace - add as space marker
              wordSegments.push([{ text: " ", bold: false, italic: false, code: false }]);
            } else {
              // It's a word - preserve the segment's formatting
              wordSegments.push([{ text: part, bold: segment.bold, italic: segment.italic, code: segment.code }]);
            }
          }
        }

        // Now wrap the word segments
        const lines: TextSegment[][] = [];
        let currentLine: TextSegment[] = [];
        let currentWidth = 0;
        const spaceWidth = regularFont.widthOfTextAtSize(" ", size);
        let lastWasSpace = true; // Start true to avoid leading space

        for (const wordSegs of wordSegments) {
          const isSpace = wordSegs.length === 1 && wordSegs[0].text.trim() === "";

          if (isSpace) {
            // Mark that we need a space before next word
            lastWasSpace = true;
            continue;
          }

          const wordWidth = measureSegments(wordSegs, size);
          const needsSpace = !lastWasSpace && currentLine.length > 0;
          const totalWidth = currentWidth + (needsSpace ? 0 : (currentLine.length > 0 ? spaceWidth : 0)) + wordWidth;

          // Check if we need a new line
          if (totalWidth > maxWidth && currentLine.length > 0) {
            lines.push(currentLine);
            currentLine = [];
            currentWidth = 0;
            lastWasSpace = true;
          }

          // Add space before word if needed
          if (currentLine.length > 0) {
            currentLine.push({ text: " ", bold: false, italic: false, code: false });
            currentWidth += spaceWidth;
          }

          currentLine.push(...wordSegs);
          currentWidth += wordWidth;
          lastWasSpace = false;
        }

        if (currentLine.length > 0) {
          lines.push(currentLine);
        }

        return lines;
      };

      // Draw formatted text segments
      const drawFormattedLine = (
        page: import("pdf-lib").PDFPage,
        segments: TextSegment[],
        x: number,
        y: number,
        size: number,
        defaultColor: import("pdf-lib").RGB
      ) => {
        let currentX = x;

        for (const segment of segments) {
          const font = getFont(segment);
          // Preserve spaces for space-only segments
          const isSpaceOnly = segment.text.trim() === "";
          const text = isSpaceOnly ? segment.text : sanitize(segment.text, true);
          if (!text) continue;

          // Don't draw anything for pure space segments, just advance position
          if (isSpaceOnly) {
            try {
              currentX += font.widthOfTextAtSize(text, size);
            } catch {
              currentX += size * 0.3; // Approximate space width
            }
            continue;
          }

          // Draw code background
          if (segment.code) {
            const textWidth = font.widthOfTextAtSize(text, size);
            page.drawRectangle({
              x: currentX - 2,
              y: y - 3,
              width: textWidth + 4,
              height: size + 4,
              color: codeBg,
            });
          }

          page.drawText(text, {
            x: currentX,
            y,
            size,
            font,
            color: segment.bold ? headingColor : defaultColor,
          });

          try {
            currentX += font.widthOfTextAtSize(text, size);
          } catch {
            currentX += text.length * size * 0.5;
          }
        }
      };

      // Detect line type
      const getLineType = (line: string): "h1" | "h2" | "h3" | "bullet" | "numbered" | "paragraph" | "empty" => {
        const trimmed = line.trim();
        if (!trimmed) return "empty";
        if (trimmed.startsWith("### ")) return "h3";
        if (trimmed.startsWith("## ")) return "h2";
        if (trimmed.startsWith("# ")) return "h1";
        if (/^[-*]\s/.test(trimmed)) return "bullet";
        if (/^\d+\.\s/.test(trimmed)) return "numbered";
        return "paragraph";
      };

      // Clean markdown prefixes
      const cleanLine = (line: string, type: string): string => {
        let cleaned = line.trim();
        if (type === "h1") cleaned = cleaned.replace(/^#\s*/, "");
        if (type === "h2") cleaned = cleaned.replace(/^##\s*/, "");
        if (type === "h3") cleaned = cleaned.replace(/^###\s*/, "");
        if (type === "bullet") cleaned = cleaned.replace(/^[-*]\s*/, "");
        if (type === "numbered") cleaned = cleaned.replace(/^\d+\.\s*/, "");
        return cleaned;
      };

      for (const explanation of explanations.sort((a, b) => a.pageNumber - b.pageNumber)) {
        let page = pdfDoc.addPage([pageWidth, pageHeight]);
        let y = pageHeight - margin;

        // Page header with accent background
        page.drawRectangle({
          x: 0,
          y: pageHeight - 60,
          width: pageWidth,
          height: 60,
          color: accentBg,
        });

        // Page number badge
        page.drawRectangle({
          x: margin,
          y: pageHeight - 45,
          width: 36,
          height: 30,
          color: primaryColor,
        });

        const pageNumText = String(explanation.pageNumber);
        const pageNumWidth = boldFont.widthOfTextAtSize(pageNumText, 16);
        page.drawText(pageNumText, {
          x: margin + (36 - pageNumWidth) / 2,
          y: pageHeight - 38,
          size: 16,
          font: boldFont,
          color: rgb(1, 1, 1),
        });

        // Title
        page.drawText(`Page ${explanation.pageNumber} Explanation`, {
          x: margin + 48,
          y: pageHeight - 36,
          size: 18,
          font: boldFont,
          color: headingColor,
        });

        // Accent underline
        page.drawRectangle({
          x: margin,
          y: pageHeight - 64,
          width: contentWidth,
          height: 3,
          color: primaryColor,
        });

        y = pageHeight - 90;

        // Content
        const content = explanation.error
          ? `**Error:** ${explanation.error}`
          : explanation.explanation || "No explanation available";

        const lines = content.split("\n");
        let prevLineType = "empty";

        for (const rawLine of lines) {
          const lineType = getLineType(rawLine);

          // Check for new page
          if (y < margin + 50) {
            page = pdfDoc.addPage([pageWidth, pageHeight]);
            y = pageHeight - margin;
          }

          if (lineType === "empty") {
            y -= paragraphSpacing;
            prevLineType = lineType;
            continue;
          }

          const cleanedText = cleanLine(rawLine, lineType);
          if (!cleanedText) continue;

          // Add spacing before headers
          if ((lineType === "h1" || lineType === "h2" || lineType === "h3") && prevLineType !== "empty") {
            y -= paragraphSpacing;
          }

          if (lineType === "h1") {
            // H1 - Large bold header with accent bar
            page.drawRectangle({
              x: margin - 6,
              y: y - 4,
              width: 4,
              height: h1Size + 6,
              color: primaryColor,
            });

            const segments = parseInlineFormatting(cleanedText);
            drawFormattedLine(page, segments.map(s => ({ ...s, bold: true })), margin + 4, y, h1Size, headingColor);
            y -= h1Size + paragraphSpacing + 4;

          } else if (lineType === "h2") {
            // H2 - Medium bold header
            page.drawRectangle({
              x: margin - 6,
              y: y - 3,
              width: 3,
              height: h2Size + 4,
              color: primaryColor,
            });

            const segments = parseInlineFormatting(cleanedText);
            drawFormattedLine(page, segments.map(s => ({ ...s, bold: true })), margin + 2, y, h2Size, headingColor);
            y -= h2Size + paragraphSpacing;

          } else if (lineType === "h3") {
            // H3 - Small bold header
            const segments = parseInlineFormatting(cleanedText);
            drawFormattedLine(page, segments.map(s => ({ ...s, bold: true })), margin, y, h3Size, headingColor);
            y -= h3Size + paragraphSpacing - 2;

          } else if (lineType === "bullet" || lineType === "numbered") {
            // Bullet point with proper indentation
            const bulletIndent = 16;
            const textIndent = 28;

            // Draw bullet or number
            if (lineType === "bullet") {
              page.drawCircle({
                x: margin + bulletIndent,
                y: y + 4,
                size: 3,
                color: bulletColor,
              });
            } else {
              const numMatch = rawLine.match(/^(\d+)\./);
              const num = numMatch ? numMatch[1] + "." : "1.";
              page.drawText(num, {
                x: margin + bulletIndent - 6,
                y,
                size: bodySize,
                font: boldFont,
                color: bulletColor,
              });
            }

            // Wrap and draw bullet text
            const wrappedLines = wrapFormattedText(cleanedText, contentWidth - textIndent - 10, bodySize);
            for (let i = 0; i < wrappedLines.length; i++) {
              if (y < margin + 30) {
                page = pdfDoc.addPage([pageWidth, pageHeight]);
                y = pageHeight - margin;
              }

              drawFormattedLine(page, wrappedLines[i], margin + textIndent, y, bodySize, textColor);
              y -= lineHeight;
            }
            y -= 4; // Extra spacing after bullet

          } else {
            // Regular paragraph with inline formatting
            const wrappedLines = wrapFormattedText(cleanedText, contentWidth, bodySize);

            for (const formattedLine of wrappedLines) {
              if (y < margin + 30) {
                page = pdfDoc.addPage([pageWidth, pageHeight]);
                y = pageHeight - margin;
              }

              drawFormattedLine(page, formattedLine, margin, y, bodySize, textColor);
              y -= lineHeight;
            }
            y -= 6; // Paragraph spacing
          }

          prevLineType = lineType;
        }

        // Footer
        page.drawLine({
          start: { x: margin, y: 40 },
          end: { x: pageWidth - margin, y: 40 },
          thickness: 0.5,
          color: rgb(0.85, 0.85, 0.85),
        });

        page.drawText("Study Helper", {
          x: margin,
          y: 24,
          size: 9,
          font: italicFont,
          color: mutedColor,
        });

        const footerText = `Page ${explanation.pageNumber}`;
        const footerWidth = italicFont.widthOfTextAtSize(footerText, 9);
        page.drawText(footerText, {
          x: pageWidth - margin - footerWidth,
          y: 24,
          size: 9,
          font: italicFont,
          color: mutedColor,
        });
      }

      const pdfBytes = await pdfDoc.save();
      const blob = new Blob([pdfBytes], { type: "application/pdf" });

      const fileName = pdfFile?.name.replace(/\.pdf$/i, "") || "document";
      const downloadName = `${fileName}_explanations.pdf`;

      const url = window.URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.style.display = "none";
      a.href = url;
      a.download = downloadName;
      document.body.appendChild(a);
      a.click();

      setTimeout(() => {
        document.body.removeChild(a);
        window.URL.revokeObjectURL(url);
      }, 100);

    } catch (error) {
      console.error("PDF generation error:", error);
      alert("Failed to generate PDF. Please try again.");
    }

    setIsGeneratingPDF(false);
  };

  const resetApp = () => {
    setPdfFile(null);
    setNumPages(0);
    setExplanations([]);
    setIsAnalyzing(false);
    setCompletedPages(0);
    setAnalysisComplete(false);
    setCustomContext("");
  };

  const hasExplanations = explanations.some(e => e.explanation && !e.error);

  return (
    <main className="min-h-screen p-6">
      <canvas ref={canvasRef} className="hidden" />

      <header className="max-w-7xl mx-auto mb-6 animate-slide-up">
        <div className="flex items-center justify-between flex-wrap gap-4">
          <div className="flex items-center gap-4">
            <div className="w-12 h-12 rounded-xl bg-gradient-to-br from-[var(--accent)] to-purple-600 flex items-center justify-center shadow-lg">
              <svg className="w-7 h-7 text-white" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 6.253v13m0-13C10.832 5.477 9.246 5 7.5 5S4.168 5.477 3 6.253v13C4.168 18.477 5.754 18 7.5 18s3.332.477 4.5 1.253m0-13C13.168 5.477 14.754 5 16.5 5c1.747 0 3.332.477 4.5 1.253v13C19.832 18.477 18.247 18 16.5 18c-1.746 0-3.332.477-4.5 1.253" />
              </svg>
            </div>
            <div>
              <h1 className="text-2xl font-bold bg-gradient-to-r from-[var(--foreground)] to-[var(--muted)] bg-clip-text text-transparent">
                Study Helper
              </h1>
              <p className="text-sm text-[var(--muted)]">AI-Powered PDF Slide Analyzer</p>
            </div>
          </div>

          {pdfFile && (
            <div className="flex items-center gap-3 flex-wrap">
              {!isAnalyzing && !analysisComplete && (
                <>
                  <button
                    onClick={analyzePages}
                    disabled={!pdfjsLib}
                    className="cursor-pointer glow-button px-6 py-3 rounded-xl text-white font-medium flex items-center gap-2 disabled:opacity-50"
                  >
                    <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 10V3L4 14h7v7l9-11h-7z" />
                    </svg>
                    Analyze All Pages
                  </button>
                  
                  {/* GPT Mode Toggle */}
                  <button
                    onClick={() => setGptMode(!gptMode)}
                    className={`cursor-pointer px-4 py-3 rounded-xl border transition-all flex items-center gap-2 ${
                      gptMode
                        ? "border-[var(--success)] bg-[var(--success)]/10 text-[var(--success)]"
                        : "border-[var(--card-border)] text-[var(--muted)] hover:text-[var(--foreground)] hover:border-[var(--muted)]"
                    }`}
                    title="Enable GPT refinement of Gemini explanations"
                  >
                    <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9.663 17h4.673M12 3v1m6.364 1.636l-.707.707M21 12h-1M4 12H3m3.343-5.657l-.707-.707m2.828 9.9a5 5 0 117.072 0l-.548.547A3.374 3.374 0 0014 18.469V19a2 2 0 11-4 0v-.531c0-.895-.356-1.754-.988-2.386l-.548-.547z" />
                    </svg>
                    <span className="text-sm font-medium">
                      GPT Mode {gptMode ? "ON" : "OFF"}
                    </span>
                  </button>
                </>
              )}

              {(analysisComplete || hasExplanations) && (
                <div className="flex items-center gap-2">
                  <button
                    onClick={() => setShowColorPicker(!showColorPicker)}
                    className={`cursor-pointer px-4 py-3 rounded-xl border transition-colors flex items-center gap-2 ${showColorPicker
                      ? "border-[var(--accent)] text-[var(--accent)]"
                      : "border-[var(--card-border)] text-[var(--muted)] hover:text-[var(--foreground)] hover:border-[var(--muted)]"
                      }`}
                    title="Customize PDF colors"
                  >
                    <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M7 21a4 4 0 01-4-4V5a2 2 0 012-2h4a2 2 0 012 2v12a4 4 0 01-4 4zm0 0h12a2 2 0 002-2v-4a2 2 0 00-2-2h-2.343M11 7.343l1.657-1.657a2 2 0 012.828 0l2.829 2.829a2 2 0 010 2.828l-8.486 8.485M7 17h.01" />
                    </svg>
                  </button>
                  <button
                    onClick={generateExplanationPDF}
                    disabled={isGeneratingPDF || !hasExplanations}
                    className="px-6 py-3 rounded-xl bg-[var(--success)] text-white font-medium flex items-center gap-2 hover:bg-[var(--success)]/80 transition-colors disabled:opacity-50"
                  >
                    {isGeneratingPDF ? (
                      <>
                        <svg className="w-5 h-5 animate-spin" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
                        </svg>
                        Generating...
                      </>
                    ) : (
                      <div className="cursor-pointer flex items-center gap-2">
                        <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4" />
                        </svg>
                        Download PDF
                      </div>
                    )}
                  </button>
                </div>
              )}

              <button
                onClick={resetApp}
                className="cursor-pointer px-4 py-3 rounded-xl border border-[var(--card-border)] text-[var(--muted)] hover:text-[var(--foreground)] hover:border-[var(--muted)] transition-colors"
              >
                <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                </svg>
              </button>
            </div>
          )}
        </div>
      </header>

      {/* Color Picker Panel */}
      {showColorPicker && (analysisComplete || hasExplanations) && (
        <div className="max-w-7xl mx-auto mb-6 animate-slide-up">
          <div className="glass-card p-5">
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-sm font-semibold flex items-center gap-2">
                <svg className="w-4 h-4 text-[var(--accent)]" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M7 21a4 4 0 01-4-4V5a2 2 0 012-2h4a2 2 0 012 2v12a4 4 0 01-4 4zm0 0h12a2 2 0 002-2v-4a2 2 0 00-2-2h-2.343M11 7.343l1.657-1.657a2 2 0 012.828 0l2.829 2.829a2 2 0 010 2.828l-8.486 8.485M7 17h.01" />
                </svg>
                PDF Color Customization
              </h3>
              <button
                onClick={() => setShowColorPicker(false)}
                className="text-[var(--muted)] hover:text-[var(--foreground)] transition-colors"
              >
                <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                </svg>
              </button>
            </div>

            <div className="flex flex-wrap gap-6">
              {/* Accent Color */}
              <div className="flex items-center gap-3">
                <label className="text-sm text-[var(--muted)]">Accent Color:</label>
                <div className="flex items-center gap-2">
                  <input
                    type="color"
                    value={pdfAccentColor}
                    onChange={(e) => setPdfAccentColor(e.target.value)}
                    className="w-10 h-10 rounded-lg cursor-pointer border-2 border-[var(--card-border)] bg-transparent"
                  />
                  <input
                    type="text"
                    value={pdfAccentColor}
                    onChange={(e) => setPdfAccentColor(e.target.value)}
                    className="w-24 px-2 py-1.5 rounded-lg bg-[var(--background)] border border-[var(--card-border)] text-sm font-mono text-[var(--foreground)]"
                  />
                </div>
              </div>

              {/* Background Color */}
              <div className="flex items-center gap-3">
                <label className="text-sm text-[var(--muted)]">Header Background:</label>
                <div className="flex items-center gap-2">
                  <input
                    type="color"
                    value={pdfBgColor}
                    onChange={(e) => setPdfBgColor(e.target.value)}
                    className="w-10 h-10 rounded-lg cursor-pointer border-2 border-[var(--card-border)] bg-transparent"
                  />
                  <input
                    type="text"
                    value={pdfBgColor}
                    onChange={(e) => setPdfBgColor(e.target.value)}
                    className="w-24 px-2 py-1.5 rounded-lg bg-[var(--background)] border border-[var(--card-border)] text-sm font-mono text-[var(--foreground)]"
                  />
                </div>
              </div>

              {/* Preset Colors */}
              <div className="flex items-center gap-3">
                <label className="text-sm text-[var(--muted)]">Presets:</label>
                <div className="flex gap-2">
                  {[
                    { accent: "#6366f1", bg: "#f5f5f8", name: "Indigo" },
                    { accent: "#10b981", bg: "#f0fdf4", name: "Emerald" },
                    { accent: "#f59e0b", bg: "#fffbeb", name: "Amber" },
                    { accent: "#ef4444", bg: "#fef2f2", name: "Rose" },
                    { accent: "#8b5cf6", bg: "#faf5ff", name: "Violet" },
                    { accent: "#0ea5e9", bg: "#f0f9ff", name: "Sky" },
                  ].map((preset) => (
                    <button
                      key={preset.name}
                      onClick={() => {
                        setPdfAccentColor(preset.accent);
                        setPdfBgColor(preset.bg);
                      }}
                      className="w-8 h-8 rounded-lg border-2 border-[var(--card-border)] hover:border-[var(--foreground)] transition-colors relative group"
                      style={{ background: `linear-gradient(135deg, ${preset.accent} 50%, ${preset.bg} 50%)` }}
                      title={preset.name}
                    >
                      <span className="absolute -bottom-6 left-1/2 -translate-x-1/2 text-xs text-[var(--muted)] opacity-0 group-hover:opacity-100 transition-opacity whitespace-nowrap">
                        {preset.name}
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {/* Preview */}
            <div className="mt-5 pt-4 border-t border-[var(--card-border)]">
              <p className="text-xs text-[var(--muted)] mb-3">Preview:</p>
              <div className="rounded-lg overflow-hidden shadow-lg" style={{ maxWidth: "400px" }}>
                <div className="p-3" style={{ backgroundColor: pdfBgColor }}>
                  <div className="flex items-center gap-2">
                    <div
                      className="w-8 h-6 rounded flex items-center justify-center text-white text-xs font-bold"
                      style={{ backgroundColor: pdfAccentColor }}
                    >
                      1
                    </div>
                    <span className="text-sm font-semibold" style={{ color: "#262626" }}>Page 1 Explanation</span>
                  </div>
                </div>
                <div className="h-1" style={{ backgroundColor: pdfAccentColor }}></div>
                <div className="p-3 bg-white">
                  <div className="flex items-center gap-2 mb-2">
                    <div className="w-1 h-4 rounded" style={{ backgroundColor: pdfAccentColor }}></div>
                    <span className="text-xs font-semibold" style={{ color: "#262626" }}>Section Header</span>
                  </div>
                  <div className="flex items-center gap-2 text-xs" style={{ color: "#404040" }}>
                    <div className="w-2 h-2 rounded-full" style={{ backgroundColor: pdfAccentColor }}></div>
                    <span><strong>Bold text</strong> with regular content</span>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {pdfFile && !isAnalyzing && !analysisComplete && (
        <div className="max-w-7xl mx-auto mb-6 animate-slide-up">
          <div className="glass-card p-4">
            <label className="block text-sm font-medium mb-2 text-[var(--muted)]">
              📝 Additional Context (optional)
            </label>
            <textarea
              value={customContext}
              onChange={(e) => setCustomContext(e.target.value)}
              placeholder="e.g., 'This is about machine learning algorithms' or 'Computer Networks course - TCP/IP protocol'"
              className="w-full px-4 py-3 rounded-xl bg-[var(--background)] border border-[var(--card-border)] text-[var(--foreground)] placeholder-[var(--muted)] focus:outline-none focus:border-[var(--accent)] transition-colors resize-none"
              rows={2}
            />
            <p className="text-xs text-[var(--muted)] mt-2">
              Add context about the subject to help AI give better explanations
            </p>
          </div>
        </div>
      )}

      {isAnalyzing && (
        <div className="max-w-7xl mx-auto mb-6 animate-slide-up">
          <div className="glass-card p-4">
            <div className="flex items-center justify-between mb-2">
              <span className="text-sm font-medium">
                Analyzing with {NUM_WORKERS} parallel workers (with auto-retry)...
              </span>
              <span className="text-sm text-[var(--muted)]">
                {completedPages} / {numPages} completed
              </span>
            </div>
            <div className="h-2 bg-[var(--card-border)] rounded-full overflow-hidden">
              <div
                className="h-full progress-bar rounded-full transition-all duration-300"
                style={{ width: `${(completedPages / numPages) * 100}%` }}
              />
            </div>
          </div>
        </div>
      )}

      <div className="max-w-7xl mx-auto">
        {!pdfFile ? (
          <div className="max-w-2xl mx-auto animate-slide-up" style={{ animationDelay: "0.1s" }}>
            <div className="glass-card p-8">
              <PDFUploader onFileSelect={handleFileSelect} isLoading={isAnalyzing} />

              <div className="mt-8 pt-8 border-t border-[var(--card-border)]">
                <h3 className="text-lg font-semibold mb-4 text-center">How it works</h3>
                <div className="grid grid-cols-3 gap-4">
                  <div className="text-center p-4">
                    <div className="w-10 h-10 rounded-full bg-[var(--accent)]/20 flex items-center justify-center mx-auto mb-3">
                      <span className="text-[var(--accent)] font-bold">1</span>
                    </div>
                    <p className="text-sm text-[var(--muted)]">Upload your PDF slides</p>
                  </div>
                  <div className="text-center p-4">
                    <div className="w-10 h-10 rounded-full bg-[var(--accent)]/20 flex items-center justify-center mx-auto mb-3">
                      <span className="text-[var(--accent)] font-bold">2</span>
                    </div>
                    <p className="text-sm text-[var(--muted)]">AI analyzes each page</p>
                  </div>
                  <div className="text-center p-4">
                    <div className="w-10 h-10 rounded-full bg-[var(--accent)]/20 flex items-center justify-center mx-auto mb-3">
                      <span className="text-[var(--accent)] font-bold">3</span>
                    </div>
                    <p className="text-sm text-[var(--muted)]">Download explanation PDF</p>
                  </div>
                </div>
              </div>
            </div>

            <div className="mt-6 text-center text-sm text-[var(--muted)]">
              <p>Powered by Google Gemini AI</p>
            </div>
          </div>
        ) : (
          <SplitPDFViewer
            pdfFile={pdfFile}
            explanations={explanations}
            onNumPages={handleNumPages}
            isAnalyzing={isAnalyzing}
            currentAnalyzingPage={completedPages}
          />
        )}
      </div>
    </main>
  );
}
