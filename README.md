# Usta Personal AI

A private, single-owner AI chat built with React, TypeScript, TanStack Start, Supabase and OpenAI.

**Kurulum (Türkçe): [KURULUM.md](KURULUM.md)**

## Features

- Streaming OpenAI answers through a secure server route (GPT-6.2 Sol by default)
- Long-term memory you can view, edit, delete or turn off
- Image, PDF and text-file analysis; files are never stored
- Hands-free voice conversations and dictation in Turkish and English
- Five personalities plus custom instructions, synced across devices
- Conversation history: search, rename, delete, drafts
- Notes with folders, pinning, Markdown, autosave and AI actions
- Usage dashboard with a monthly token budget and optional official OpenAI costs
- One owner only (`OWNER_EMAIL`), with invite-based first setup and password recovery

## Development

```sh
bun install
cp .env.example .env   # then fill it in
bun run dev
bun run test
bunx tsc -p . --noEmit
bun run build          # Vercel is detected automatically; Cloudflare otherwise
bun run build:node && bun run start   # any Node 22+ server
```
