# HAFISCO Simple Inventory Management System

Stock-only inventory app: React frontend, Node/Express REST API, **PostgreSQL**.

**Scope:** products, categories, stock movements, stock reports, and inventory valuation (buying price, selling price, and potential profit on current stock).

## Requirements

- Node.js 18+
- PostgreSQL 14+ (16 recommended)
- npm

## Project structure

```
/agent
  database/
    schema.sql      # tables + constraints (PostgreSQL)
    seed.sql        # sample categories & products
  backend/          # Express API (port 4000)
  frontend/         # React (Vite) UI (port 5173)
  README.md
```

## Database setup

1. Start PostgreSQL.
2. Create a database and user (example):

```sql
CREATE USER hafisco WITH PASSWORD 'hafisco_pass';
CREATE DATABASE hafisco_inventory OWNER hafisco;
```

3. Load schema and seed:

```bash
psql -U hafisco -d hafisco_inventory -f database/schema.sql
psql -U hafisco -d hafisco_inventory -f database/seed.sql
```

On Render: create a **PostgreSQL** instance, then run the same two files against its `DATABASE_URL`.

### Tables

- `categories` — id, category_name, description, created_at
- `products` — id, product_name, product_code, category_id, description, colour, size, quantity, minimum_stock_level, buying_price, selling_price, created_at, updated_at
- `stock_movements` — id, product_id, movement_type (`IN` | `OUT` | `ADJUSTMENT`), quantity, remarks, created_at

## Backend setup

```bash
cd backend
cp .env.example .env
# edit DB_* or set DATABASE_URL (and DB_SSL=true on Render)
npm install
npm start
```

API base: `http://localhost:4000/api`

Health check: `GET /api/health`

### Main endpoints

| Method | Path | Description |
|--------|------|-------------|
| GET | `/api/dashboard` | Stock summary, financial valuation, recently added |
| GET/POST | `/api/categories` | List / create |
| GET/PUT/DELETE | `/api/categories/:id` | Read / update / delete |
| GET/POST | `/api/products` | List (search, category filter) / create |
| GET/PUT/DELETE | `/api/products/:id` | Detail / update / delete |
| GET/POST | `/api/stock/movements` | History / Stock In, Out, Adjustment |
| GET | `/api/reports/products` | All products (+ `?format=csv`) |
| GET | `/api/reports/low-stock` | Low stock report |
| GET | `/api/reports/out-of-stock` | Out of stock report |
| GET | `/api/reports/movements` | Movement history report |

Stock Out is rejected when it would make quantity negative. Product quantity is updated only through stock movements (and initial qty on create).

## Frontend setup

```bash
cd frontend
cp .env.example .env
npm install
npm run dev
```

Open `http://localhost:5173`.

`VITE_API_BASE_URL` defaults to `http://localhost:4000/api`.

## Deploy (Render + Vercel)

See Project doc `/cursor/stores/self/docs/render-deploy.md` (or summary below):

1. Render PostgreSQL → run `schema.sql` + `seed.sql`
2. Render Web Service, root `backend`, env `DATABASE_URL` + `DB_SSL=true`
3. Vercel frontend, env `VITE_API_BASE_URL=https://YOUR-API.onrender.com/api`

## Features

- **Dashboard** — total products, total stock qty, low-stock count, out-of-stock count, recently added, plus total buying value, total selling value, and total potential profit for stock on hand
- **Products** — CRUD with mandatory buying and selling prices, search, category filter, detail view, unit profit and potential profit, In Stock / Low Stock / Out of Stock badges
- **Categories** — CRUD
- **Stock** — Stock In, Stock Out, Adjustment + movement history
- **Reports** — all / low / out-of-stock / movements with CSV export

## Notes

- Buying and selling prices are required, non-negative, and stored with two decimal places (Nigerian Naira). Unit profit and potential profit are calculated on the server from the current available quantity. Potential profit is stock valuation, not realized profit from sales.
- Colour is free-text (not a preset list).
- SKU / `product_code` is optional but unique when set.
- Prepared / parameterised queries are used throughout (no string-concatenated SQL).

## Sales and point of sale

Staff sign in before using the app. On startup the API creates an admin, a manager, and a cashier when those usernames do not already exist. Change those passwords after the first login. Cashiers can use the point of sale, invoices, and payments. Buying prices and profit stay hidden from cashiers. Admins and managers can apply discounts, manage shops, and see profit.

Open Point of Sale, choose the shop, add products from the inventory database, and complete the sale. Stock is reduced at that shop only. The product total remains the sum of the shop quantities.

The previous inventory stored one quantity per product. The first time the sales tables are created, that quantity is placed in Shop 1. Move stock to Shop 2 or Shop 3 from Shops, or record Stock In for the correct shop, before selling there.

Checkout writes the sale, its lines, payments, and stock movements in one database transaction. Printing or downloading an invoice does not change stock.

The API applies `backend/sql/sales_module.sql` when it starts. To apply it manually:

```bash
psql -U hafisco -d hafisco_inventory -f database/sales_module.sql
```
