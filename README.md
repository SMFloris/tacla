<div align="center">

# Tacla

### A modern, self-hostable web-client for IRC

**BETA — built for testing, experimentation, and early feedback**

Connect to IRC networks, join channels, find people, and keep conversations
within reach—even after closing your browser.

</div>

> [!WARNING]
> **Tacla is beta software.** Expect incomplete features, rough edges, and
> breaking changes. Do not rely on it as your only IRC client yet.

![Tacla showing a Libera.Chat channel, conversation details, and the user list](meta/chat.png)

## Why Tacla?

Tacla brings the familiarity of a modern team-chat interface to IRC without
hiding what makes IRC useful. Networks live in a compact rail, channels and
direct messages stay organized in one sidebar, and conversation details remain
close at hand.

The name **Tacla** comes from the Romanian word **„taclale”**, meaning to talk
or chat—often used for the simple pleasure of sitting together and having a
conversation.

## Features

- **Multiple IRC networks** with a friendly network directory and connection setup
- **Persistent conversations** powered by an IRC bouncer that stays connected
- **Channel discovery** with searchable, cached IRC channel lists
- **Direct messages** by nickname or by finding users from shared channels
- **Fast message search** with partial, case-insensitive matching and jump-to-result
- **Rich chat experience** with Markdown, emoji, attachments, topics, MOTD, and member lists
- **Slack-like navigation** with compact messages, resizable details, and familiar controls

<table>
  <tr>
    <td width="50%">
      <img src="meta/dm.png" alt="Starting a direct message in Tacla" />
      <p align="center"><strong>Find someone or enter any IRC nickname</strong></p>
    </td>
    <td width="50%">
      <img src="meta/networks.png" alt="Choosing an IRC network in Tacla" />
      <p align="center"><strong>Connect through the built-in network directory</strong></p>
    </td>
  </tr>
</table>

## Try it

You need Docker with Docker Compose.

```sh
docker compose up -d --build
```

Open [http://localhost:3000](http://localhost:3000) and sign in with the local
development account:

```text
Username: admin
Password: admin
```

> [!IMPORTANT]
> These credentials are only suitable for local testing. Change
> `SOJU_ADMIN_USER` and `SOJU_ADMIN_PASS` in `docker-compose.yml` before making
> Tacla reachable by anyone else.

Your connections and message history are kept in Docker volumes, so normal
container restarts do not erase your conversations.

## About Soju

Tacla uses a **modified, experimental fork of
[Soju](https://codeberg.org/emersion/soju)**. The fork adds the integration
needed by this beta and must not be confused with the official upstream Soju
project. Tacla also uses [VictoriaLogs](https://victoriametrics.com/products/victorialogs/)
for message history.

If you are looking for the official IRC bouncer, use the upstream
[Soju repository](https://codeberg.org/emersion/soju).

## Feedback

Tacla is still taking shape. Bug reports, usability notes, and ideas from IRC
users are especially welcome.
