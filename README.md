# MatterMatch AI (core version)
Needs Node 26, Python 3.12, Docker Desktop. Run in PowerShell from this folder.

## 1. Database
If you already created `mattermatch-db`, run `docker start mattermatch-db` instead of the first line.

    docker run --name mattermatch-db -e POSTGRES_PASSWORD=change_me -e POSTGRES_DB=mattermatch -p 5433:5432 -d postgis/postgis:17-3.5
    docker cp database/schema.sql mattermatch-db:/schema.sql
    docker exec mattermatch-db psql -U postgres -d mattermatch -f /schema.sql

## 2. AI service (terminal 1)

    cd ai-service
    py -3.12 -m venv .venv
    .\.venv\Scripts\Activate.ps1
    pip install -r requirements.txt
    uvicorn main:app --port 8000

For real image classification (large download): `pip install transformers torch pillow`, then restart.

## 3. Backend (terminal 2)

    cd backend
    Copy-Item .env.example .env    # then set JWT_SECRET
    npm install
    npm start

## 4. Frontend (terminal 3)

    cd frontend
    npm install
    npm run dev

Open http://localhost:5173. Health check: http://localhost:5000/api/health

## Demo
Supplier: Find buyers. Buyer: send a request. Supplier: accept and dispatch. Open the passport.

## Not built yet
PDF/OCR, carbon estimates, route lines, admin, MatterBot, simulator, notifications, password reset,
listing edit/delete/search, verification, tests, deployment.
