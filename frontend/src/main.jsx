import { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import './styles.css';

const CATS = ['textile', 'plastic', 'metal', 'paper', 'wood', 'organic', 'construction', 'glass'];
let token = sessionStorage.token;
async function api(path, body, method = body ? 'POST' : 'GET') {
  const isForm = body instanceof FormData;
  const r = await fetch('/api' + path, { method, body: isForm ? body : body && JSON.stringify(body),
    headers: { ...(token && { Authorization: `Bearer ${token}` }), ...(body && !isForm && { 'Content-Type': 'application/json' }) } });
  const data = await r.json();
  if (!r.ok) throw new Error(data.error);
  return data;
}
const toast = m => { const t = Object.assign(document.createElement('div'), { className: 'toast', textContent: m, role: 'status' }); document.body.append(t); setTimeout(() => t.remove(), 4000); };
const run = fn => fn().catch(e => toast(e.message));
const values = e => { e.preventDefault(); return Object.fromEntries(new FormData(e.target)); };
const Field = ({ name, label, type = 'number', ...p }) => <input name={name} placeholder={label} aria-label={label} type={type} step="any" required {...p} />;
const Select = ({ name, options }) => <select name={name} aria-label={name}>{options.map(o => <option key={o}>{o}</option>)}</select>;

function Login({ done }) {
  const [join, setJoin] = useState(false);
  const submit = e => { const v = values(e); run(async () => done(await api(join ? '/register' : '/login', join ? { ...v, lat: +v.lat, lon: +v.lon } : v))); };
  return <div className="landing">
    <div className="hero"><h1>Waste for one.<br />Resource for another.</h1>
      <p>List unused material, see which industries can use it and why, then track it to delivery.</p>
      <div className="flow"><span>Textile mill<small>500 kg cotton offcuts</small></span><i /><span>Fibre works<small>needs 400 kg</small></span></div></div>
    <div className="card auth"><h2>{join ? 'Create your organisation' : 'Log in'}</h2>
      <form onSubmit={submit}>
        <Field name="email" label="Email" type="email" /><Field name="password" label="Password" type="password" />
        {join && <><Field name="org" label="Organisation" type="text" /><Select name="role" options={['supplier', 'buyer', 'recycler']} />
          <Field name="lat" label="Latitude" /><Field name="lon" label="Longitude" /></>}
        <button>{join ? 'Register' : 'Log in'}</button>
      </form>
      <button className="link" onClick={() => setJoin(!join)}>{join ? 'I have an account' : 'Create an account'}</button>
      <p className="muted">Demo: supplier@demo.test or buyer@demo.test, password demo1234</p></div></div>;
}

function MapView() {
  const box = useRef(null);
  useEffect(() => {
    const map = L.map(box.current).setView([11.5, 78.5], 7);
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { attribution: '© OpenStreetMap contributors' }).addTo(map);
    let live = true;
    run(async () => { const points = await api('/map'); if (live) points.forEach(p => {
      const label = document.createElement('span'); label.textContent = `${p.org} (${p.role})`;
      L.circleMarker([p.lat, p.lon], { radius: 9, color: { supplier: '#0f3d2e', buyer: '#d98a00', recycler: '#2563a8' }[p.role] }).addTo(map).bindPopup(label);
    }); });
    return () => { live = false; map.remove(); };
  }, []);
  return <section className="card"><h2>Network map</h2><p className="muted">Green: suppliers. Amber: buyers. Blue: recyclers.</p><div ref={box} className="map" /></section>;
}

function Dashboard({ user }) {
  const [list, setList] = useState([]), [tx, setTx] = useState([]), [matches, setMatches] = useState(null);
  const [tab, setTab] = useState('materials'), [impact, setImpact] = useState(null);
  const load = () => run(async () => { setList(await api('/listings')); setTx(await api('/transactions')); setImpact(await api('/impact')); });
  useEffect(() => { load(); }, []);
  const supplier = user.role === 'supplier';
  const add = (path, message) => e => { const v = values(e); run(async () => { await api(path, v); e.target.reset(); toast(message); load(); }); };
  const analyze = (id, file) => run(async () => {
    const f = new FormData(); f.append('image', file);
    const r = await api(`/listings/${id}/analyze`, f);
    toast(`${r.mode}. Category: ${r.category ?? 'unknown'}. Confidence: ${r.confidence ?? 'n/a'}`);
  });
  return <div className="shell">
    <nav>{['materials', 'orders', 'map', 'impact'].map(t => <button key={t} className={tab === t ? 'on' : ''} onClick={() => setTab(t)}>{t[0].toUpperCase() + t.slice(1)}</button>)}</nav>
    <main>{tab === 'materials' && <>
    <section className="card"><h2>{supplier ? 'List a material' : 'What you need'}</h2>
      <form onSubmit={supplier ? add('/listings', 'Listing saved') : add('/requirements', 'Requirement saved')}>
        <Select name="category" options={CATS} />
        {supplier ? <><Field name="name" label="Material name" type="text" /><Field name="quantity" label="Quantity (kg)" />
          <Select name="grade" options={['A', 'B', 'C']} /><Field name="purity" label="Reported purity %" required={false} /><Field name="price" label="Price Rs/kg" /></>
          : <><Field name="quantity" label="Quantity (kg)" /><Select name="min_grade" options={['A', 'B', 'C']} /><Field name="min_purity" label="Minimum purity %" />
            <Field name="max_price" label="Maximum Rs/kg" /><Field name="max_km" label="Maximum distance km" /></>}
        <button>Save</button>
      </form></section>

    <section className="card"><h2>{supplier ? 'Your listings' : 'Marketplace'}</h2>
      {list.filter(l => !supplier || l.mine).map(l => <div className="row" key={l.id}>
        <b>{l.name}</b><span>{l.category}, {l.quantity} kg, grade {l.grade}, Rs {l.price}/kg</span>
        <a className="underline" href={`/?passport=${l.token}`}>Passport</a>
        {supplier ? <><button onClick={() => run(async () => setMatches(await api(`/listings/${l.id}/matches`)))}>Find buyers</button>
          <input type="file" accept="image/*" aria-label="Analyse photo" onChange={e => e.target.files[0] && analyze(l.id, e.target.files[0])} /></>
          : <form onSubmit={e => { const v = values(e); run(async () => { await api('/transactions', { listing_id: l.id, quantity: v.quantity }); load(); }); }}>
            <Field name="quantity" label="kg" /><button>Send request</button></form>}
      </div>)}</section>

    {matches && <section className="card"><h2>Recommended buyers</h2>
      {!matches.length && <p>No buyer meets the category, quality and purity requirements.</p>}
      {matches.map((m, i) => <div className="row" key={i}>
        <b>{m.org}: {m.score}/100</b><meter min="0" max="100" value={m.score} /><span>about {m.km} km (straight line), transport about Rs {m.transport_rs}</span>
        <p className="w-full">{Object.entries(m.breakdown).map(([k, v]) => `${k} ${v}`).join(', ')}. Data {m.data}. {m.gaps.join('. ') || 'All requirements met.'}</p>
      </div>)}</section>}

    </>}
    {tab === 'map' && <MapView />}
    {tab === 'impact' && impact && <section className="card"><h2>Impact so far</h2>
      <div className="stats">{[[impact.kg, 'kg delivered and confirmed'], [impact.exchanges, 'completed exchanges'], [impact.listed, 'materials listed'], [impact.organisations, 'organisations']].map(([n, l]) => <div key={l}><b>{n}</b>{l}</div>)}</div>
      <p className="muted">Quantities are as reported by users. Carbon savings are not shown until sourced emission factors are added.</p></section>}
    {tab === 'orders' && <section className="card"><h2>Requests and orders</h2>
      {!tx.length && <p>No requests yet.</p>}
      {tx.map(t => <div className="row" key={t.id}><span>{t.name}, {t.quantity} kg: <b>{t.status}</b></span>
        {t.next.map(s => <button key={s} onClick={() => run(async () => { await api(`/transactions/${t.id}`, { status: s }, 'PATCH'); load(); })}>Mark {s}</button>)}
      </div>)}</section>}
  </main></div>;
}

function Passport({ id }) {
  const [p, setP] = useState(null);
  useEffect(() => { run(async () => setP(await api(`/passport/${id}`))); }, [id]);
  if (!p) return <main>Loading passport…</main>;
  return <main className="card"><h2>Material passport: {p.name}</h2>
    <p>ID {id}</p>
    <p>Reported by supplier: {p.category}, {p.quantity} kg available, grade {p.grade}, purity {p.purity ?? 'not reported'}</p>
    <p>AI estimate: {p.ai_result ? `${p.ai_result.category ?? 'unknown'} (${p.ai_result.mode})` : 'none'}</p>
    <p>Laboratory verified: no</p>
    <img src={p.qr} alt="QR code for this passport" />
    <h2>History</h2>{p.events.map((e, i) => <p key={i}>{new Date(e.at).toLocaleString()}: {e.status}</p>)}
    <a className="underline" href="/">Back</a></main>;
}

function App() {
  const [user, setUser] = useState(JSON.parse(sessionStorage.user || 'null'));
  const passport = new URLSearchParams(location.search).get('passport');
  const done = s => { token = sessionStorage.token = s.token; sessionStorage.user = JSON.stringify(s.user); setUser(s.user); };
  return <><header><b>MatterMatch AI</b>{user && <button onClick={() => { sessionStorage.clear(); location.href = '/'; }}>Log out {user.org}</button>}</header>
    {passport ? <Passport id={passport} /> : user ? <Dashboard user={user} /> : <Login done={done} />}</>;
}
createRoot(document.getElementById('root')).render(<App />);
