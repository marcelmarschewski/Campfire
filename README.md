# Campfire
A small chat app: servers, DMs, pictures, voice messages, voice/video calls, screen share, and servers you can code.

## Setup
1. **Supabase**: make a free project at https://supabase.com
2. Open **SQL Editor**, paste all of `supabase.sql`, press **Run** (once).
3. **Project Settings -> API**: copy the Project URL and the anon (publishable) key into `config.js`.
   Never use the `service_role` / secret key.
4. **GitHub**: make a new repository, then **Add file -> Upload files** and upload everything in this folder.
5. In the repository: **Settings -> Pages -> Deploy from a branch -> main -> / (root) -> Save**.
6. After a minute your site is at `https://YOURNAME.github.io/REPONAME/`.
7. In Supabase: **Authentication -> URL Configuration**, set Site URL to that address.
   By default new accounts must click an email link. The free built-in email sender is very limited,
   so for a small friend group you can turn off "Confirm email" in the Email sign-in settings.

## Using it
- `+` makes a server, the arrow joins one with an invite code.
- Server owner: **</> code server** edits the server page (HTML, CSS, JavaScript) and the colors.
- **+ new DM** then type your friend's username.
- Call: open a DM or a voice channel and press **join call**.

## Good to know
- Server pages run in a locked box. They can't read accounts or messages or load things from the internet
  (images must be `data:` URLs).
- Calls connect people directly, so people in a call can learn each other's IP address.
  Only call people you trust. Some school/work/mobile networks block calls unless you add a TURN server in `calls.js`.
- Calls work best with up to about 4-6 people.
- There are no ban/kick/report tools yet, so only share invites with people you know.
