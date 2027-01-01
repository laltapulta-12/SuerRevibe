# Super-Revibe Backend

Production-ready modular monolith backend for **Super-Revibe**, an online learning platform focused on university students in Bangladesh (initially Daffodil International University — DIU).

Built with **TypeScript, Express 5, PostgreSQL, Prisma 7, Zod 4, Argon2id, JWT + Rotating Refresh Tokens, Pino, S3-compatible Object Storage, Vitest/Supertest, and OpenAPI 3.1 / Swagger UI**.

## Quick Links
- [Setup & Local Commands](docs/SETUP.md)
- [API Guide (for Frontend Devs)](docs/API.md)
- [Architecture & Key Flows](docs/ARCHITECTURE.md)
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
npm run dev                   # starts server on http://localhost:4000
```

- **Website (Frontend + Backend combined):** `http://localhost:4000/`
- **API Base URL:** `http://localhost:4000/api/v1`
- **Swagger UI:** `http://localhost:4000/api/docs`
- **OpenAPI Spec JSON:** `http://localhost:4000/api/openapi.json`
- **Health Check:** `http://localhost:4000/api/v1/health/ready`
