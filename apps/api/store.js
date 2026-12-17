const fs = require('node:fs');
const path = require('node:path');

const empty = () => ({ applications: [], tasks: [], contacts: [], documents: [], notes: [], users: [] });
class Store {
  constructor(file = path.join(__dirname, 'data', 'db.json')) {
    this.file = file;
    fs.mkdirSync(path.dirname(file), { recursive: true });
    if (!fs.existsSync(file)) fs.writeFileSync(file, JSON.stringify(empty(), null, 2));
    this.data = JSON.parse(fs.readFileSync(file, 'utf8'));
    for (const key of Object.keys(empty())) this.data[key] ||= [];
  }
  all(key) { return this.data[key]; }
  save() { fs.writeFileSync(this.file, JSON.stringify(this.data, null, 2)); }
  create(key, value) { const item = { id: crypto.randomUUID(), createdAt: new Date().toISOString(), ...value }; this.data[key].push(item); this.save(); return item; }
  update(key, id, patch) { const item = this.data[key].find(x => x.id === id); if (!item) return null; Object.assign(item, patch, { updatedAt: new Date().toISOString() }); this.save(); return item; }
  remove(key, id) { const n = this.data[key].length; this.data[key] = this.data[key].filter(x => x.id !== id); if (n === this.data[key].length) return false; this.save(); return true; }
}
module.exports = { Store };
