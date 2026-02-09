# Study Helper - AI-Powered PDF Slide Analyzer

A Next.js web application that uses Google's Gemini AI to analyze PDF lecture slides and generate detailed explanations for each page.

## Features

- 📄 **PDF Upload**: Drag and drop or click to upload your PDF lecture materials
- 🤖 **AI Analysis**: Uses Gemini 2.0 Flash to analyze each slide and generate comprehensive explanations
- 👀 **Split View**: Side-by-side view of source material and AI-generated explanations
- 🔄 **Synchronized Scrolling**: Both panels scroll together for easy comparison
- 📥 **Export PDF**: Download all explanations as a PDF with 1:1 page mapping

## Getting Started

### Prerequisites

- Node.js 18+ 
- pnpm (recommended) or npm
- Google Gemini API key

### Installation

1. Install dependencies:
```bash
pnpm install
```

2. Set up your environment variables:
```bash
# Create .env.local file
echo "GEMINI_API_KEY=your_api_key_here" > .env.local
```

3. Get your Gemini API key from [Google AI Studio](https://aistudio.google.com/app/apikey)

4. Run the development server:
```bash
pnpm dev
```

5. Open [http://localhost:3000](http://localhost:3000) in your browser

## Usage

1. **Upload PDF**: Drag and drop your lecture slides or click to browse
2. **Start Analysis**: Click "Analyze All Pages" to begin AI analysis
3. **Review**: View source slides on the left, explanations on the right
4. **Download**: Once complete, click "Download Explanations PDF" to save

## Tech Stack

- **Framework**: Next.js 15 with App Router
- **Language**: TypeScript
- **Styling**: Tailwind CSS 4
- **AI**: Google Gemini 2.0 Flash
- **PDF Viewing**: react-pdf + pdfjs-dist
- **PDF Generation**: pdf-lib

## Project Structure

```
src/
├── app/
│   ├── api/
│   │   └── analyze/
│   │       └── route.ts    # Gemini API integration
│   ├── globals.css         # Global styles
│   ├── layout.tsx          # Root layout
│   └── page.tsx            # Main page with state management
├── components/
│   ├── PDFUploader.tsx     # File upload component
│   └── SplitPDFViewer.tsx  # Split view with sync scroll
└── types/
    └── index.ts            # TypeScript types
```

## Environment Variables

| Variable | Description |
|----------|-------------|
| `GEMINI_API_KEY` | Your Google Gemini API key |

## License

MIT
