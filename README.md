# GitSignal: GitHub Repository Analyzer

Paste a public GitHub repo URL and get an honest, specific review of what it says about you as a developer.

Live: [gitsignal-sd.vercel.app](https://gitsignal-sd.vercel.app)

## What it does

Each report includes:

- **Overall score (0–10)** and a one-sentence engineer's verdict
- **Hiring signal**: Pass, Maybe or Proceed, with the reason
- **Tutorial clone detection**, with the evidence
- **Score breakdown**: signal vs noise, originality, code quality, commit quality, recruiter impact
- **What impresses and what concerns**, skill signals and red flags
- **Commits, dependencies, tests and README**, each reviewed separately
- **Improvements**, ordered by priority, with what to do, why and how much effort

GitSignal reads the README, the root file list, one dependency file, the last 30 commits and the language breakdown. It does not read the source code itself, so treat the code quality score as an estimate.

## Local setup

You need Node.js 20 or newer.

```bash
git clone https://github.com/Sathwik-0/gitsignal
cd gitsignal
npm install
cp .env.example .env.local
```

Fill in `.env.local`, then run:

```bash
npm run dev
```

Open [http://localhost:3000](http://localhost:3000). Restart the server after changing `.env.local`.

### Environment variables

| Variable | Needed? | What it's for |
|---|---|---|
| `GITHUB_TOKEN` | Strongly recommended | Raises GitHub's limit from 60 to 5,000 requests per hour. Create a [fine-grained token](https://github.com/settings/personal-access-tokens) with read-only access to public repositories. It expires, so note the date. |
| `GROQ_API_KEY` | At least one AI key | [console.groq.com](https://console.groq.com) |
| `GEMINI_API_KEY` | At least one AI key | [aistudio.google.com](https://aistudio.google.com) |
| `GROQ_MODEL` | Optional | Defaults to `openai/gpt-oss-120b` |
| `GEMINI_MODEL` | Optional | Defaults to `gemini-3.5-flash-lite` |

Set both AI keys if you can, so one provider can cover for the other. Never commit `.env.local`.

### Checks

```bash
npm test        # unit tests; GitHub and AI are mocked, so no quota is used
npm run lint
npm run build
```

## Deploy to Vercel

1. Import the repo at [vercel.com](https://vercel.com).
2. Add the environment variables under **Settings → Environment Variables**.
3. Deploy. Every push to `main` deploys again.

After changing a variable, click **Redeploy**; running deployments keep the old value. To see which variables are set and which models are in use, open `/api/analyze` in a browser. It never shows any part of a key.

## How it works

1. **GitHub:** one analysis makes 6 API calls, or 5 if the repo has no dependency file. That allows about 10 analyses per hour without a token and about 830 with one.
2. **AI:** repos with a README of up to 4,000 characters go to Groq first, and longer ones go to Gemini first. If the first provider fails, the other one is tried.
3. **Validation:** the answer must match the schema in `lib/analysis.js`. If it doesn't, the model gets one chance to fix it. After that the visitor sees an error, never a partial report.

Groq's free tier allows 8,000 tokens per minute and 200,000 per day for `gpt-oss-120b`, shared by every app on the account. One analysis can use most of a minute's allowance.

## When something breaks

| Message | What to do |
|---|---|
| GitHub access needs renewing | Create a new `GITHUB_TOKEN`, update it in Vercel and redeploy |
| GitHub limit reached | Wait until the time shown. If it happens often, check that `GITHUB_TOKEN` is set |
| AI limit reached | Wait, or add the second AI key |
| AI is unavailable | Look for `[GitSignal]` in the Vercel logs. A 404 there usually means the model was retired |

To replace a retired model, set `GROQ_MODEL` or `GEMINI_MODEL`, or change the default in `lib/config.js`. Check the current lists for [Groq](https://console.groq.com/docs/deprecations) and [Gemini](https://ai.google.dev/gemini-api/docs/deprecations). The Groq model must support [strict structured outputs](https://console.groq.com/docs/structured-outputs).

## Tech stack

Next.js 15 (App Router), React 18, Zod for validation, Vitest for tests, and the Groq, Gemini and GitHub REST APIs. There is no database.
