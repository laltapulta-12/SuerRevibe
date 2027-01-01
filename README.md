# SuperRevibe

Full-stack online learning platform for **CSE & Software Engineering** university students in Bangladesh (initially focused on Daffodil International University — DIU).

Built with **TypeScript, Express 5, PostgreSQL, Prisma 7, Zod 4, Argon2id, JWT + Rotating Refresh Tokens, Pino, S3-compatible Object Storage, OpenAPI 3.1 / Swagger UI, and an integrated zero-build HTML/CSS/JS frontend (`public/`)**.

## Quick Links
- [Frontend Guide (`public/`)](docs/FRONTEND.md)
- [Setup & Local Commands](docs/SETUP.md)
- [API Guide](docs/API.md)
- [Architecture & Cloud Overview](docs/ARCHITECTURE.md)
- [Database Design & ERD](docs/DATABASE.md)
- [Database Audit (V1 PDFs)](docs/AUDIT.md)
- [Security Controls](docs/SECURITY.md)
- [Testing Guide](docs/TESTING.md)
- [Deployment Guide](docs/DEPLOYMENT.md)
- [Milestone Progress](PROGRESS.md)

## Quick Start (PowerShell)

```powershell
Copy-Item .env.example .env   # configure DATABASE_URL, TEST_DATABASE_URL, JWT_ACCESS_SECRET, SEED_PASSWORD
npm install
npm run db:init               # creates init + constraints migrations in PostgreSQL
npm run prisma:seed           # seeds admin, instructor, students, DIU departments, courses, quiz, coupons
npm run dev                   # starts website + API on http://localhost:4000
```

- **Website (Frontend + Backend combined):** `http://localhost:4000/`
- **API Base URL:** `http://localhost:4000/api/v1`
- **Swagger UI:** `http://localhost:4000/api/docs`
- **OpenAPI Spec JSON:** `http://localhost:4000/api/openapi.json`
- **Health Check:** `http://localhost:4000/api/v1/health/ready`

## Team
H.M. Shafayet Tonmoy · Noor A Mussadik Nafiz · Mazedul Hasan Mahin · Shahed Khan Emon
