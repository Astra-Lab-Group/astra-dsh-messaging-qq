# QQ adapter

Status: contract. Scope: map the official QQ bot platform onto the messaging core.

- Auth: an app access token from the platform's token endpoint, refreshed on connect.
- Receiving: the platform's WebSocket gateway (`C2C_MESSAGE_CREATE`, `GROUP_AT_MESSAGE_CREATE`); bot-authored events are ignored.
- Sending: `/v2/users/{openid}/messages` for a direct conversation, `/v2/groups/{group_openid}/messages` for a group one.
- Conversation ids are namespaced (`user:` / `group:`) so the Platform Host maps them without ambiguity.
- **Real-connection verification: not performed.** The platform requires an approved bot application; the suite runs against a local mock of the token endpoint, gateway and REST API.
- Credentials come from `QQ_BOT_APP_ID` / `QQ_BOT_CLIENT_SECRET` and are never logged.
