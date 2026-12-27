import io
from fastapi import FastAPI, File, UploadFile
from pydantic import BaseModel

app = FastAPI()
CATS = ["textile", "plastic", "metal", "paper", "wood", "organic", "construction", "glass"]
W = {"material": 35, "quality": 25, "quantity": 15, "location": 15, "price": 10}
GRADE = {"A": 3, "B": 2, "C": 1}
try:  # optional real model: pip install transformers torch pillow
    from transformers import pipeline
    from PIL import Image
    clip = pipeline("zero-shot-image-classification", model="openai/clip-vit-base-patch32")
except Exception:
    clip = None

@app.get("/health")
def health():
    return {"ok": True, "vision": "clip" if clip else "demo"}

@app.post("/classify")
async def classify(image: UploadFile = File(...)):
    if not clip:
        name = (image.filename or "").lower()
        guess = next((c for c in CATS if c in name), None)
        return {"mode": "DEMO (file name only, image not analysed)", "category": guess, "confidence": None}
    img = Image.open(io.BytesIO(await image.read())).convert("RGB")
    top = clip(img, candidate_labels=[f"{c} waste" for c in CATS])[0]
    return {"mode": "AI estimate from appearance", "category": top["label"].split()[0], "confidence": round(top["score"], 2)}

class MatchIn(BaseModel):
    listing: dict
    candidates: list[dict]

@app.post("/match")
def match(data: MatchIn):
    l, out = data.listing, []
    for r in data.candidates:
        # Hard gates: a failed gate removes the buyer, whatever the score would be
        if r["category"] != l["category"] or GRADE[l["grade"]] < GRADE[r["min_grade"]]:
            continue
        purity, qty, price = l["purity"], float(l["quantity"]), float(l["price"])
        if qty <= 0 or (purity is not None and float(purity) < float(r["min_purity"])):
            continue
        km = float(r["km"])
        parts = {"material": 0.5 if purity is None else 1.0, "quality": 1.0,
                 "quantity": min(qty / float(r["quantity"]), 1),
                 "location": max(0, 1 - km / float(r["max_km"])),
                 "price": 1 if price <= float(r["max_price"]) else float(r["max_price"]) / price}
        gaps = []
        if purity is None: gaps.append("Purity not reported")
        if parts["quantity"] < 1: gaps.append("Supplies only part of the quantity needed")
        if km > float(r["max_km"]): gaps.append("Beyond preferred distance")
        if parts["price"] < 1: gaps.append("Price above buyer limit")
        load = min(qty, float(r["quantity"]))
        out.append({"org": r["org"], "buyer_id": r["buyer_id"], "km": round(km),
                    "score": round(sum(W[k] * v for k, v in parts.items())),
                    "breakdown": {k: round(W[k] * v, 1) for k, v in parts.items()}, "gaps": gaps,
                    # assumed Rs 6 per tonne-km (kg units); replace with a real quote
                    "transport_rs": round(load / 1000 * km * 6),
                    "data": "complete" if purity is not None else "partial"})
    return sorted(out, key=lambda m: -m["score"])
