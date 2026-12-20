# Fine Arts - Read me

---

## Art Management App

A full-stack web application for managing fine art merchandise across multiple shops, accounts, and customer galleries. Built with **Nuxt 3**, **Vue 3**, **TypeScript**, and **Tailwind CSS**, the app integrates with **Nextcloud** for file storage and **PostgreSQL** (via Drizzle ORM) for data persistence. It is deployed with Docker Compose and provides an intuitive interface for browsing, searching, linking, and sharing artwork with clients.

### Key Features

- **Multi-Method File Search**
  - Semantic search (RAG) using Qwen3 embedding models with relevance percentages
  - Filename-based text search for quick lookups
  - Reverse image search using visual fingerprinting to find similar artwork
  - Grid-based file browser with thumbnail previews, pagination, and filtering

- **Shop & Account Management**
  - Create and manage multiple shops (Society6, Artheroes, PhotoWall, etc.) with associated accounts
  - Link artwork files to specific shop accounts and track published status per account
  - Linked files dashboard with per-shop search, file counts, and one-click unlink

- **Gallery Management**
  - Create curated galleries with images, captions, and per-gallery guest access control
  - Responsive grid layout with configurable tile sizes
  - Admin preview-as-guest mode to verify the client experience
  - Captions and description pool shared across galleries

- **Annotations & Claims**
  - Real-time annotation chats using Server-Sent Events (SSE) — no polling
  - Company-scoped thread visibility: guests see only their company's threads + global threads
  - Per-user read tracking with unread badges and dashboard counters
  - Claim workflow: pending, claimed, declined, with guest revocation support
  - Thread resolution and archive to keep active conversations uncluttered

- **Tags & Descriptions Pipeline**
  - LLM-powered tag and description generation with configurable prompts
  - Staging system: review, edit, and approve results before pushing to the database
  - Configurable LLM host settings (address, port, model, API key) stored on the app volume
  - Per-run generation options: max tags, temperature, max tokens, thinking mode

- **Administration**
  - Role-based access control: admin, user, guest roles
  - Users synced from Nextcloud groups; roles assigned automatically on login
  - Company management with domain-based auto-assignment and manual overrides
  - App settings dashboard: AI/LLM server, RAG search models, browse folders, user management, re-indexing

### Current State (December 2026)

- Guest engagement is fully live: likes, claims, and real-time annotation chats with a dedicated guest "My Activity" dashboard
- Thread resolution and archive keep active conversations tidy (admin Active/Archive toggle, guest Archived tab)
- LLM server configuration moved to App Settings and is volume-backed, so settings survive container restarts
- The tag and description generation pipeline stages results for review before pushing to the database
- Security remediation completed: SQL injection fixed, debug endpoints removed, seed-admin locked down
- Annotation chat hardening: owner-only edit/delete with 2-minute grace window, resolved threads frozen

### Screenshots

#### Gallery Management
Curate galleries, assign images, manage captions, and control guest access.

<img src='images/Shop_app_Gallery_management.png' width=80%>

#### Guest Gallery View
Likes and claim buttons on gallery tiles, visible to guests and admins.

<img src='images/Screenshot_20261220_151843.png' width=80%>

#### Annotations & Interest
Admin dashboard with sortable activity rows, claim status dropdowns, and the annotation chat drawer.

<img src='images/Shop_app_annotations-chat_&_claims.png' width=80%>

#### My Activity (Guest Dashboard)
Guest conversations, claim statuses, and liked artworks in one place.

<img src='images/Screenshot_20261220_151832.png' width=80%>

#### Tag & Description Generator
Select files and generate tags and descriptions with per-run options.

<img src='images/Shop_app_tags&desc_generator_file_picker.png' width=80%>

#### Tag & Description Generation
Generation settings with staging actions (stage tags, descriptions, or both).

<img src='images/Shop_app_generator_view.png' width=80%>

#### Review Data
Review and edit staged tags and descriptions before pushing them to the database.

<img src='images/Screenshot_20261220_145933.png' width=80%>

#### App Settings - AI / LLM Server
Configure the LLM host, model, tokens, and temperature; stored on the app volume.

<img src='images/Screenshot_20261220_150703.png' width=80%>

#### App Settings - RAG Search
RAG embedding model selection, caching, and index rebuild.

<img src='images/Screenshot_20261220_150711.png' width=80%>

#### App Settings - User Management
Roles sync from Nextcloud groups; company assignment controls annotation visibility.

<img src='images/Screenshot_20261220_150751.png' width=80%>

Video: further tag and description management in the Tags & Descriptions Manager.

<video src='images/tags_more_managment.webm' width=80% controls></video>

### Tech Stack

| Layer | Technology |
|-------|-----------|
| Frontend Framework | Nuxt 3 (Vue 3, TypeScript) |
| Styling | Tailwind CSS |
| Backend API | Nuxt Server Routes (Nitro) |
| Real-time | Server-Sent Events (SSE) |
| RAG Search | Qwen3 Embedding Models + TF-IDF |
| Database | PostgreSQL (via Drizzle ORM) |
| File Storage | Nextcloud WebDAV |
| Deployment | Docker Compose |

---

## Postgres - Where to Find What Data
- File Locations are availible in Table `oc_filecache` in column `path`
- File tags are availible in Table `oc_systemtag`
- File tag mappings are availible in Table `oc_systemtag_object_mapping`

## Cloud - Docker env setup
The Docker-Compose.yml is an all in one Setup file for this work environment.
It is important to setup an .env file for the environment credentials & settings.
- _See files in `docker-compose-setup`_
- ```mkdir``` & ```chown 775``` your volume path
- Install from folder with `docker compose up -d`

It includes a Nextcloud installation which is published via a cloudflare tunnel.
The Nextcloud Database is PSQL and can be accessed via ssh/5432.
Nextcloud is used as Source Database. <br>