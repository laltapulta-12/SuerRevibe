# Setup (Windows PowerShell)

Needs **Node.js 24.11+ (or 26 LTS)** and either **local PostgreSQL** or **Docker Desktop**.

## Option A: Using Local PostgreSQL (already installed)

1. Open SQL Shell (`psql`) or pgAdmin as `postgres` and create the role & two databases:
   ```sql
   CREATE USER revibe WITH PASSWORD 'your_local_password';
   CREATE DATABASE revibe_dev OWNER revibe;
   CREATE DATABASE revibe_test OWNER revibe;
   ```
2. Copy `.env.example` to `.env`:
   ```powershell
   cd F:\SuperRevibe
   Copy-Item .env.example .env
   ```
   Update in `.env`:
   - `DATABASE_URL=postgresql://revibe:your_local_password@localhost:5432/revibe_dev`
   - `TEST_DATABASE_URL=postgresql://revibe:your_local_password@localhost:5432/revibe_test`
   - `JWT_ACCESS_SECRET` (generate with `node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"`)
   - `SEED_PASSWORD` (any 12+ character password for sample accounts)
3. Install, migrate, seed, and start:
   ```powershell
   npm install
   npm run db:init        # first time only: creates init + constraints migrations
   npm run prisma:seed
   npm run dev            # API: http://localhost:4000/api/v1 | Swagger: http://localhost:4000/api/docs
   ```

## Option B: Using Docker Compose

```powershell
cd F:\SuperRevibe
Copy-Item .env.example .env   # set POSTGRES_PASSWORD, DATABASE_URL, TEST_DATABASE_URL, JWT_ACCESS_SECRET, SEED_PASSWORD
npm install
docker compose up -d
npm run db:init
npm run prisma:seed
npm run dev
```

> If port `5432` is already used by local PostgreSQL, change the host port mapping in `docker-compose.yml` (e.g., `127.0.0.1:5433:5432`) and update `.env` URLs to `:5433`.

## Commands Reference

| Command | Purpose |
|---------|---------|
| `npm run dev` | Start dev server with watch mode |
| `npm run build` | Generate Prisma client and compile TypeScript to `dist/` |
| `npm start` | Run compiled production build |
| `npm run lint` | Run ESLint |
| `npm run format` | Format code with Prettier |
| `npm run typecheck` | Generate Prisma client and run `tsc --noEmit` |
| `npm test` | Run unit tests |
| `npm run test:integration` | Migrate `*_test` DB and run integration tests |
| `npm run db:init` | Create initial migration + `constraints.sql` migration |
| `npm run prisma:generate` | Regenerate Prisma client |
| `npm run prisma:migrate` | Create/apply dev migrations |
| `npm run prisma:deploy` | Apply committed migrations (CI/production) |
| `npm run prisma:seed` | Populate development sample data |

## Seeded Sample Accounts

All seeded accounts use your `SEED_PASSWORD` from `.env`:
- **Admin:** `admin@example.test`
- **Instructor:** `instructor@example.test`
- **Students:** `student1@example.test`, `student2@example.test`, `student3@example.test`
