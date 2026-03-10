# Study Helper - AI-Powered PDF Slide Analyzer

A Next.js web application that uses Google's Gemini AI to analyze PDF lecture slides and generate detailed explanations for each page.

## Features

- 📄 **PDF Upload**: Drag and drop or click to upload your PDF lecture materials
- 🤖 **AI Analysis**: Uses Gemini 2.0 Flash to analyze each slide and generate comprehensive explanations
- ✨ **GPT Refinement**: Optional GPT-4 mode to further refine and improve Gemini explanations
- 👀 **Split View**: Side-by-side view of source material and AI-generated explanations
- 🔄 **Synchronized Scrolling**: Both panels scroll together for easy comparison
- 📥 **Export PDF**: Download all explanations as a PDF with 1:1 page mapping

## Getting Started

### Prerequisites

- Node.js 18+ 
- pnpm (recommended) or npm
- Google Gemini API key
- OpenAI API key (optional, for GPT refinement mode)

### Installation

1. Install dependencies:
```bash
pnpm install
```

2. Set up your environment variables:
```bash
# Create .env.local file with your API keys
GEMINI_API_KEY=your_gemini_api_key_here
OPENAI_API_KEY=your_openai_api_key_here  # Optional, only needed for GPT mode
```

3. Get your API keys:
   - Gemini API key from [Google AI Studio](https://aistudio.google.com/app/apikey)
   - OpenAI API key from [OpenAI Platform](https://platform.openai.com/api-keys) (optional)

4. Run the development server:
```bash
pnpm dev
```

5. Open [http://localhost:3000](http://localhost:3000) in your browser

## UsEnable GPT Mode** (optional): Toggle "GPT Mode" to refine Gemini explanations with GPT-4
3. **Start Analysis**: Click "Analyze All Pages" to begin AI analysis
4. **Review**: View source slides on the left, explanations on the right
5. **Download**: Once complete, click "Download Explanations PDF" to save

### AI Processing Modes

- **Standard Mode (GPT OFF)**: Uses only Google Gemini 2.0 Flash for analysis
- **GPT Mode (GPT ON)**: Uses Gemini for initial analysis, then refines with GPT-4o-mini for improved clarity and engagement
2. **Start Analysis**: Click "Analyze All Pages" to begin AI analysis
3. **Review**: View source slides on the left, explanations on the right
4. **Download**: Once complete, click "Download Explanations PDF" to save
 + OpenAI GPT-4o-mini (optional)
## Tech Stack

- **Framework**: Next.js 15 with App Router
- **Language**: TypeScript
- **Styling**: Tailwind CSS 4
- **AI**: Google Gemini 2.0 Flash
- **PDF Viewing**: react-pdf + pdfjs-dist
- **PDF Generation**: pdf-lib

## Proje├── analyze/
│   │   │   └── route.ts    # Gemini API integration
│   │   └── refine/
│   │       └── route.ts    # OpenAI GPT refinement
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

## Environment Variables Required |
|----------|-------------|----------|
| `GEMINI_API_KEY` | Your Google Gemini API key | Yes |
| `OPENAI_API_KEY` | Your OpenAI API key | No (only for GPT mode)
|----------|-------------|
| `GEMINI_API_KEY` | Your Google Gemini API key |

## License

MIT
