# usage-band

A thin usage bar above the message box in the Claude desktop app (Code tab). From left to right it shows:

- messages sent this session, including those from before a summary (counted from the conversation saved on your computer)
- speed of the latest response, in tokens per second
- estimated cost of the latest turn and of the session, at API list prices
- 5-hour limit used, and minutes until it resets
- time until the conversation's prompt cache expires
- context used

Type `/usage-band` to show or hide it.

## Install

At the prompt of a terminal session (`claude`):

```
/plugin install usage-band --marketplace unalalperenyigit-crypto/usage-band
```

If asked, answer `y` to add the marketplace, then choose the user scope to have the bar in every project.

In the desktop app: click **+** next to the message box, then **Plugins**, then **Add marketplace** with `unalalperenyigit-crypto/usage-band`, then **Add plugin**.
