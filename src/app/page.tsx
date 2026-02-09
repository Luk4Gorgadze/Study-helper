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
  const canvasRef = useRef<HTMLCanvasElement>(null);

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

        return {
          pageNumber,
          explanation: data.explanation,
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

      const pageWidth = 612;
      const pageHeight = 792;
      const margin = 55;
      const contentWidth = pageWidth - margin * 2;

      const bodySize = 11;
      const headingSize = 13;
      const lineHeight = 17;

      // Colors
      const primaryColor = rgb(0.18, 0.25, 0.55);
      const accentColor = rgb(0.35, 0.45, 0.75);
      const textColor = rgb(0.12, 0.12, 0.12);
      const mutedColor = rgb(0.4, 0.4, 0.4);
      const bulletColor = rgb(0.3, 0.5, 0.8);
      const bgColor = rgb(0.95, 0.95, 0.98);

      // Sanitize text for PDF (remove non-ASCII chars)
      const sanitize = (text: string) => {
        return text.replace(/[^\x20-\x7E]/g, " ").replace(/\s+/g, " ").trim();
      };

      // Simple word wrap
      const wrapText = (text: string, maxWidth: number, font: typeof regularFont, size: number): string[] => {
        const words = text.split(" ");
        const lines: string[] = [];
        let currentLine = "";

        for (const word of words) {
          const testLine = currentLine ? currentLine + " " + word : word;
          try {
            const width = font.widthOfTextAtSize(testLine, size);
            if (width > maxWidth && currentLine) {
              lines.push(currentLine);
              currentLine = word;
            } else {
              currentLine = testLine;
            }
          } catch {
            currentLine = testLine;
          }
        }
        if (currentLine) lines.push(currentLine);
        return lines;
      };

      for (const explanation of explanations.sort((a, b) => a.pageNumber - b.pageNumber)) {
        let page = pdfDoc.addPage([pageWidth, pageHeight]);
        let y = pageHeight - margin;

        // Header background
        page.drawRectangle({
          x: 0,
          y: pageHeight - 50,
          width: pageWidth,
          height: 50,
          color: bgColor,
        });

        // Page number box
        page.drawRectangle({
          x: margin,
          y: pageHeight - 40,
          width: 32,
          height: 26,
          color: primaryColor,
        });

        page.drawText(String(explanation.pageNumber), {
          x: margin + (explanation.pageNumber >= 10 ? 8 : 12),
          y: pageHeight - 33,
          size: 14,
          font: boldFont,
          color: rgb(1, 1, 1),
        });

        // Title
        page.drawText(sanitize(`Slide ${explanation.pageNumber} - Explanation`), {
          x: margin + 45,
          y: pageHeight - 32,
          size: 15,
          font: boldFont,
          color: primaryColor,
        });

        // Accent line
        page.drawLine({
          start: { x: margin, y: pageHeight - 55 },
          end: { x: pageWidth - margin, y: pageHeight - 55 },
          thickness: 2,
          color: accentColor,
        });

        y = pageHeight - 75;

        // Content
        const content = explanation.error
          ? `Error: ${explanation.error}`
          : explanation.explanation || "No explanation available";

        const lines = content.split("\n");

        for (const rawLine of lines) {
          const line = sanitize(rawLine);
          if (!line) {
            y -= 8;
            continue;
          }

          // Check for new page
          if (y < margin + 30) {
            page = pdfDoc.addPage([pageWidth, pageHeight]);
            y = pageHeight - margin;
          }

          // Detect formatting
          const isHeader = line.startsWith("#") || (line.endsWith(":") && line.length < 50 && !line.startsWith("-"));
          const isBullet = line.startsWith("-") || line.startsWith("*") || /^\d+\./.test(line);

          // Clean markdown
          let cleanText = line
            .replace(/^#+\s*/, "")
            .replace(/\*\*/g, "")
            .replace(/\*/g, "")
            .replace(/:$/, "");

          if (isHeader) {
            y -= 10;

            // Accent bar
            page.drawRectangle({
              x: margin - 8,
              y: y - 3,
              width: 4,
              height: 16,
              color: accentColor,
            });

            page.drawText(cleanText, {
              x: margin,
              y,
              size: headingSize,
              font: boldFont,
              color: primaryColor,
            });
            y -= lineHeight + 10;

          } else if (isBullet) {
            const bulletText = cleanText.replace(/^[-*]\s*/, "").replace(/^\d+\.\s*/, "");

            // Bullet dot
            page.drawText("*", {
              x: margin + 4,
              y: y + 1,
              size: 8,
              font: boldFont,
              color: bulletColor,
            });

            const wrappedLines = wrapText(bulletText, contentWidth - 20, regularFont, bodySize);
            for (let i = 0; i < wrappedLines.length; i++) {
              if (y < margin + 20) {
                page = pdfDoc.addPage([pageWidth, pageHeight]);
                y = pageHeight - margin;
              }
              page.drawText(wrappedLines[i], {
                x: margin + 18,
                y,
                size: bodySize,
                font: regularFont,
                color: textColor,
              });
              y -= lineHeight;
            }
            y -= 2;

          } else {
            // Regular text
            const wrappedLines = wrapText(cleanText, contentWidth, regularFont, bodySize);
            for (const wrappedLine of wrappedLines) {
              if (y < margin + 20) {
                page = pdfDoc.addPage([pageWidth, pageHeight]);
                y = pageHeight - margin;
              }
              page.drawText(wrappedLine, {
                x: margin,
                y,
                size: bodySize,
                font: regularFont,
                color: textColor,
              });
              y -= lineHeight;
            }
            y -= 4;
          }
        }

        // Footer
        page.drawLine({
          start: { x: margin, y: 45 },
          end: { x: pageWidth - margin, y: 45 },
          thickness: 0.5,
          color: rgb(0.85, 0.85, 0.85),
        });

        page.drawText("Study Helper", {
          x: margin,
          y: 28,
          size: 8,
          font: italicFont,
          color: mutedColor,
        });

        page.drawText(`Page ${explanation.pageNumber}`, {
          x: pageWidth - margin - 45,
          y: 28,
          size: 8,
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
                <button
                  onClick={analyzePages}
                  disabled={!pdfjsLib}
                  className="glow-button px-6 py-3 rounded-xl text-white font-medium flex items-center gap-2 disabled:opacity-50"
                >
                  <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 10V3L4 14h7v7l9-11h-7z" />
                  </svg>
                  Analyze All Pages
                </button>
              )}

              {(analysisComplete || hasExplanations) && (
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
                    <>
                      <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4" />
                      </svg>
                      Download PDF
                    </>
                  )}
                </button>
              )}

              <button
                onClick={resetApp}
                className="px-4 py-3 rounded-xl border border-[var(--card-border)] text-[var(--muted)] hover:text-[var(--foreground)] hover:border-[var(--muted)] transition-colors"
              >
                <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                </svg>
              </button>
            </div>
          )}
        </div>
      </header>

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
