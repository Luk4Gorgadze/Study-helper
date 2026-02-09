"use client";

import { useEffect, useRef, useState, useCallback } from "react";
import dynamic from "next/dynamic";
import { PageExplanation } from "@/types";
import ReactMarkdown from "react-markdown";

// Dynamically import react-pdf components with no SSR
const Document = dynamic(
    () => import("react-pdf").then((mod) => mod.Document),
    { ssr: false }
);

const Page = dynamic(
    () => import("react-pdf").then((mod) => mod.Page),
    { ssr: false }
);

interface SplitPDFViewerProps {
    pdfFile: File;
    explanations: PageExplanation[];
    onNumPages: (numPages: number) => void;
    isAnalyzing: boolean;
    currentAnalyzingPage: number;
}

export default function SplitPDFViewer({
    pdfFile,
    explanations,
    onNumPages,
    isAnalyzing,
    currentAnalyzingPage,
}: SplitPDFViewerProps) {
    const [numPages, setNumPages] = useState<number>(0);
    const [pdfUrl, setPdfUrl] = useState<string>("");
    const [pageWidth, setPageWidth] = useState(500);
    const [isClient, setIsClient] = useState(false);

    const leftPanelRef = useRef<HTMLDivElement>(null);
    const rightPanelRef = useRef<HTMLDivElement>(null);
    const isScrollingSyncRef = useRef(false);

    // Set up PDF.js worker on client side only
    useEffect(() => {
        setIsClient(true);
        import("react-pdf").then((pdfjs) => {
            pdfjs.pdfjs.GlobalWorkerOptions.workerSrc = `//unpkg.com/pdfjs-dist@${pdfjs.pdfjs.version}/build/pdf.worker.min.mjs`;
        });
    }, []);

    useEffect(() => {
        const url = URL.createObjectURL(pdfFile);
        setPdfUrl(url);
        return () => URL.revokeObjectURL(url);
    }, [pdfFile]);

    useEffect(() => {
        const updateWidth = () => {
            const containerWidth = leftPanelRef.current?.clientWidth || 600;
            setPageWidth(Math.min(containerWidth - 48, 700));
        };

        updateWidth();
        window.addEventListener("resize", updateWidth);
        return () => window.removeEventListener("resize", updateWidth);
    }, []);

    const onDocumentLoadSuccess = ({ numPages }: { numPages: number }) => {
        setNumPages(numPages);
        onNumPages(numPages);
    };

    // Synchronized scrolling
    const handleScroll = useCallback((source: "left" | "right") => {
        if (isScrollingSyncRef.current) return;

        const sourcePanel = source === "left" ? leftPanelRef.current : rightPanelRef.current;
        const targetPanel = source === "left" ? rightPanelRef.current : leftPanelRef.current;

        if (!sourcePanel || !targetPanel) return;

        isScrollingSyncRef.current = true;

        const scrollPercentage = sourcePanel.scrollTop / (sourcePanel.scrollHeight - sourcePanel.clientHeight);
        const targetScrollTop = scrollPercentage * (targetPanel.scrollHeight - targetPanel.clientHeight);

        targetPanel.scrollTop = targetScrollTop;

        requestAnimationFrame(() => {
            isScrollingSyncRef.current = false;
        });
    }, []);

    useEffect(() => {
        const leftPanel = leftPanelRef.current;
        const rightPanel = rightPanelRef.current;

        const handleLeftScroll = () => handleScroll("left");
        const handleRightScroll = () => handleScroll("right");

        leftPanel?.addEventListener("scroll", handleLeftScroll);
        rightPanel?.addEventListener("scroll", handleRightScroll);

        return () => {
            leftPanel?.removeEventListener("scroll", handleLeftScroll);
            rightPanel?.removeEventListener("scroll", handleRightScroll);
        };
    }, [handleScroll]);

    return (
        <div className="flex h-[calc(100vh-200px)] gap-1 animate-slide-up">
            {/* Left Panel - Source PDF */}
            <div className="flex-1 flex flex-col glass-card overflow-hidden">
                <div className="px-4 py-3 border-b border-[var(--card-border)] flex items-center justify-between">
                    <div className="flex items-center gap-2">
                        <div className="w-3 h-3 rounded-full bg-red-500"></div>
                        <div className="w-3 h-3 rounded-full bg-yellow-500"></div>
                        <div className="w-3 h-3 rounded-full bg-green-500"></div>
                    </div>
                    <span className="text-sm font-medium text-[var(--muted)]">
                        Source Material
                    </span>
                    <span className="page-indicator">{numPages} pages</span>
                </div>

                <div
                    ref={leftPanelRef}
                    className="flex-1 overflow-y-auto p-6"
                >
                    {isClient && pdfUrl && (
                        <Document
                            file={pdfUrl}
                            onLoadSuccess={onDocumentLoadSuccess}
                            loading={
                                <div className="flex items-center justify-center h-64">
                                    <div className="loading-pulse w-16 h-16 rounded-full bg-[var(--accent)]"></div>
                                </div>
                            }
                        >
                            {Array.from(new Array(numPages), (_, index) => (
                                <div
                                    key={`page_${index + 1}`}
                                    className="mb-8 relative"
                                    id={`source-page-${index + 1}`}
                                >
                                    <div className="absolute top-4 left-4 z-10 page-indicator">
                                        Page {index + 1}
                                    </div>
                                    <div className="bg-white rounded-lg shadow-xl overflow-hidden">
                                        <Page
                                            pageNumber={index + 1}
                                            width={pageWidth}
                                            renderTextLayer={false}
                                            renderAnnotationLayer={false}
                                        />
                                    </div>
                                </div>
                            ))}
                        </Document>
                    )}
                </div>
            </div>

            {/* Divider */}
            <div className="split-divider w-1 cursor-col-resize hover:w-2 transition-all"></div>

            {/* Right Panel - Explanations */}
            <div className="flex-1 flex flex-col glass-card overflow-hidden">
                <div className="px-4 py-3 border-b border-[var(--card-border)] flex items-center justify-between">
                    <div className="flex items-center gap-2">
                        <div className="w-3 h-3 rounded-full bg-red-500"></div>
                        <div className="w-3 h-3 rounded-full bg-yellow-500"></div>
                        <div className="w-3 h-3 rounded-full bg-green-500"></div>
                    </div>
                    <span className="text-sm font-medium text-[var(--muted)]">
                        AI Explanations
                    </span>
                    <span className="page-indicator">
                        {explanations.filter(e => e.explanation && !e.isLoading).length} / {numPages} analyzed
                    </span>
                </div>

                <div
                    ref={rightPanelRef}
                    className="flex-1 overflow-y-auto p-6"
                >
                    {Array.from(new Array(numPages), (_, index) => {
                        const pageNum = index + 1;
                        const explanation = explanations.find(e => e.pageNumber === pageNum);
                        const isCurrentlyAnalyzing = isAnalyzing && currentAnalyzingPage === pageNum;

                        return (
                            <div
                                key={`explanation_${pageNum}`}
                                className="mb-8"
                                id={`explanation-page-${pageNum}`}
                                style={{ minHeight: pageWidth * 1.4 }}
                            >
                                <div className="explanation-card h-full">
                                    <div className="flex items-center justify-between mb-4">
                                        <h3 className="text-lg font-semibold flex items-center gap-2">
                                            <span className="w-8 h-8 rounded-lg bg-[var(--accent)] flex items-center justify-center text-sm">
                                                {pageNum}
                                            </span>
                                            Page {pageNum} Explanation
                                        </h3>
                                        {explanation?.explanation && !explanation.isLoading && (
                                            <span className="text-xs px-2 py-1 rounded-full bg-[var(--success)]/20 text-[var(--success)]">
                                                ✓ Analyzed
                                            </span>
                                        )}
                                    </div>

                                    {isCurrentlyAnalyzing ? (
                                        <div className="flex flex-col items-center justify-center py-12 gap-4">
                                            <div className="loading-pulse w-12 h-12 rounded-full bg-[var(--accent)]"></div>
                                            <p className="text-[var(--muted)] text-sm">
                                                Analyzing page {pageNum}...
                                            </p>
                                        </div>
                                    ) : explanation?.error ? (
                                        <div className="p-4 rounded-lg bg-[var(--error)]/10 border border-[var(--error)]/30">
                                            <p className="text-[var(--error)] text-sm">{explanation.error}</p>
                                        </div>
                                    ) : explanation?.explanation ? (
                                        <div className="markdown-content prose prose-invert max-w-none">
                                            <ReactMarkdown>{explanation.explanation}</ReactMarkdown>
                                        </div>
                                    ) : (
                                        <div className="flex flex-col items-center justify-center py-12 gap-4 text-[var(--muted)]">
                                            <svg className="w-12 h-12 opacity-50" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M9.663 17h4.673M12 3v1m6.364 1.636l-.707.707M21 12h-1M4 12H3m3.343-5.657l-.707-.707m2.828 9.9a5 5 0 117.072 0l-.548.547A3.374 3.374 0 0014 18.469V19a2 2 0 11-4 0v-.531c0-.895-.356-1.754-.988-2.386l-.548-.547z" />
                                            </svg>
                                            <p className="text-sm">Waiting for analysis...</p>
                                        </div>
                                    )}
                                </div>
                            </div>
                        );
                    })}
                </div>
            </div>
        </div>
    );
}
