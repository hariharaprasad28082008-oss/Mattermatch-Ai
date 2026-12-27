CREATE EXTENSION IF NOT EXISTS postgis;
CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE TABLE users(id SERIAL PRIMARY KEY, email TEXT UNIQUE NOT NULL, password_hash TEXT NOT NULL,
  org TEXT NOT NULL, role TEXT NOT NULL CHECK(role IN('supplier','buyer','recycler')),
  location GEOGRAPHY(Point,4326) NOT NULL);
CREATE TABLE listings(id SERIAL PRIMARY KEY, supplier_id INT NOT NULL REFERENCES users, name TEXT NOT NULL,
  category TEXT NOT NULL, quantity NUMERIC NOT NULL CHECK(quantity>=0), grade CHAR(1) NOT NULL CHECK(grade IN('A','B','C')),
  purity NUMERIC CHECK(purity BETWEEN 0 AND 100), price NUMERIC NOT NULL CHECK(price>=0),
  token UUID UNIQUE NOT NULL DEFAULT gen_random_uuid(), ai_result JSONB, created_at TIMESTAMPTZ DEFAULT now());
CREATE TABLE requirements(id SERIAL PRIMARY KEY, buyer_id INT NOT NULL REFERENCES users, category TEXT NOT NULL,
  quantity NUMERIC NOT NULL CHECK(quantity>0), min_grade CHAR(1) NOT NULL CHECK(min_grade IN('A','B','C')),
  min_purity NUMERIC NOT NULL, max_price NUMERIC NOT NULL, max_km NUMERIC NOT NULL CHECK(max_km>0));
CREATE TABLE transactions(id SERIAL PRIMARY KEY, listing_id INT NOT NULL REFERENCES listings,
  buyer_id INT NOT NULL REFERENCES users, quantity NUMERIC NOT NULL CHECK(quantity>0), status TEXT NOT NULL DEFAULT 'requested');
CREATE TABLE history(id SERIAL PRIMARY KEY, transaction_id INT NOT NULL REFERENCES transactions,
  status TEXT NOT NULL, at TIMESTAMPTZ DEFAULT now());

-- DEMO DATA (fictional). Password for all: demo1234
INSERT INTO users(email,password_hash,org,role,location) VALUES
('supplier@demo.test',crypt('demo1234',gen_salt('bf')),'Demo Kovai Textiles','supplier',ST_MakePoint(76.96,11.02)),
('buyer@demo.test',crypt('demo1234',gen_salt('bf')),'Demo Erode Fibre Works','buyer',ST_MakePoint(77.72,11.34)),
('recycler@demo.test',crypt('demo1234',gen_salt('bf')),'Demo Chennai Recyclers','recycler',ST_MakePoint(80.27,13.08));
INSERT INTO listings(supplier_id,name,category,quantity,grade,purity,price) VALUES(1,'Cotton cutting waste','textile',500,'B',92,25);
INSERT INTO requirements(buyer_id,category,quantity,min_grade,min_purity,max_price,max_km) VALUES
(2,'textile',400,'B',85,30,200),(3,'textile',1000,'C',70,18,600);
