# Namma Fresh Veg Mart — Dynamic Product & Owner-Only Admin App

Database-driven English + Tamil vegetable storefront and owner-only Admin Dashboard built with Node.js (`node:sqlite`), Express, React, and Tailwind CSS.

## Quick Start

1. Install dependencies (already installed):
   ```powershell
   npm.cmd install
   ```
2. Build the frontend:
   ```powershell
   npm.cmd run build
   ```
3. Start the server (serves both the backend API and built UI on one port):
   ```powershell
   node server/index.js
   ```
4. Access the app:
   - **Customer Storefront:** `http://localhost:4000/`
   - **Private Owner Admin Login:** `http://localhost:4000/admin/login`

## Owner Credentials (First Boot)

On first run (if `OWNER_INITIAL_PASSWORD` is not set in `.env`), the server generates a random one-time password and 6 backup recovery codes inside:
- `server/.owner-bootstrap.txt`

No admin credentials are stored in frontend code, and public admin registration is disabled. After logging in, change your password and enable Two-Factor Authentication (2FA) under **Owner Security**.

## Automated Tests

```powershell
npm.cmd test
```
