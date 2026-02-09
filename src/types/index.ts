export interface PageExplanation {
  pageNumber: number;
  explanation: string;
  isLoading?: boolean;
  error?: string;
}

export interface AnalysisState {
  isAnalyzing: boolean;
  currentPage: number;
  totalPages: number;
  explanations: PageExplanation[];
  error?: string;
}

export interface PDFFile {
  file: File;
  url: string;
  numPages: number;
}

