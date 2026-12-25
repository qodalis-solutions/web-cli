# How the product is described (2026-12-25)

The product is no longer described as "a web terminal with servers behind it". Every README, package description
and docs introduction uses the description below, adapted to its place. Decided by the owner on 2026-12-25.

## The description

**Qodalis** is a platform for building and running the back office of an application or a site: a server you extend
with plugins, a web Console to operate it, and a command line for everything the Console does.

- **The server** (Node.js, .NET or Python, the same API on all three) runs inside your application or on its own.
  Plugins add what a back office needs: users and sign-in, jobs, flows (automation with a visual builder), content,
  reports, messaging, files, databases, Docker, a public API, and your own.
- **Qodalis Console** is the web interface of a server: pages for every plugin, permissions per person and group,
  11 languages, light and dark themes.
- **Qodalis CLI** is the terminal: a web terminal you embed in Angular, React, Vue or plain TypeScript, where every
  server feature is also a command. It also works with no server at all, as a terminal with its own plugins.
- **Where it runs:** on your own machines (on premise, your cloud account, a container next to your app). A hosted
  service with a private instance per organization is planned (console.qodalis.com) and is not available yet.

## Rules

- Lead with what a person can do with it; name the three parts; say where it runs.
- "Qodalis Console" or "the Console", never "dashboard". "Plugin store", never "marketplace", in text people read.
- Do not describe the hosted service as available, do not name prices or dates. One sentence that it is planned, with
  no link until the site exists.
- Each repository's README keeps its own focus after the introduction: web-cli is still the place to learn the
  terminal and its packages; a server's README still starts with how to install and mount it. Only the opening
  description, the "part of" table and the package `description` fields change; nothing technical is rewritten.
- The servers are "Qodalis servers" (the packages keep their names: `@qodalis/cli-server-node`,
  `qodalis-cli-server`, `Qodalis.Cli`). The web terminal's packages keep "Qodalis CLI".
- Plain words, short sentences, no slogans.
