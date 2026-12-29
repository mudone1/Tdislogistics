# Personal chat helper

Reads private messages on the owner's personal WhatsApp and puts a drafted reply for each one in their own "Message yourself" chat. Copy, edit and send it yourself. It is separate from the two TDIS bot numbers and shares nothing with them.

- `toOwner` in `src/whatsapp.ts` is the only send, and it takes no recipient.
- Groups, statuses and channels are ignored. Chats stay unread and the phone keeps ringing.
- It waits 8 seconds for the person to stop typing, then drafts one reply per message. If you answer first, no draft is made.
- Voice notes, and pictures without a caption, get no draft.
- Login codes and passwords are not stored or sent to the AI.
- The last 30 lines of each chat, up to 14 days, are kept in `DATA_DIR/chats.json`, and deleted when the phone is unlinked.
- Message text goes to the AI provider that writes the draft: Mistral, then Groq, then Gemini.

Commands, typed in your own chat: `helper`, `helper pause`, `helper resume`, `helper skip Paul`, `helper unskip Paul`, `helper slang word = meaning`.

## Railway

New service from this repo: Dockerfile path `chat-helper/Dockerfile`, health check `/internal/health`, watch pattern `chat-helper/**`, one replica, a volume at `/data`, and the variables in `.env.example` with `DATA_DIR=/data`. Then open `/qr?key=<QR_KEY>` and scan. To stop it for good: WhatsApp, Settings, Linked devices, log it out.
