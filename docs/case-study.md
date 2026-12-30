# Nocturne: case study

**Live:** https://nocturne.proximity-dev.com

## What it is
A tracker for films, series and anime with watch parties. It was rebuilt from an unfinished prototype as a portfolio piece that a visitor can try in one click.

## Decisions worth telling
- **One-click demo.** Each visitor gets a private, temporary sample account, so reviewers see a full library without signing up and cannot spoil it for each other.
- **AniList's terms ruled out its API.** They bar tracker services, so anime comes from TMDB and AniList users import their own data download instead.
- **No relay server.** Parties connect peer to peer (STUN only), which keeps running costs at nothing. The join and create screens say what that means.
- **Redesign before launch.** The first design worked but did not feel cinematic. It was replaced by one built around large artwork and the next thing to watch.

## Engineering
TypeScript end to end (TanStack Start, Elysia with Eden Treaty, Drizzle, PostgreSQL, Better Auth), WebRTC with a WebSocket room server, additive migrations, rehearsed rollback and restored backups, rate limits, a security review and an exploratory QA pass on the live site whose findings were fixed and retested.

## What is not proven
Real phones, Safari, iOS, Firefox and screen readers; a party over mobile data; the AniList importer against a real download. No email verification or password reset.
