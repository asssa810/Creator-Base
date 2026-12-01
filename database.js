const fs = require('fs');
const path = require('path');

const DB_DIR = path.join(__dirname, 'data');
if (!fs.existsSync(DB_DIR)) fs.mkdirSync(DB_DIR, { recursive: true });

const getTable = (tableName) => {
  const filePath = path.join(DB_DIR, `${tableName}.json`);
  if (!fs.existsSync(filePath)) fs.writeFileSync(filePath, JSON.stringify({}));
  return JSON.parse(fs.readFileSync(filePath, 'utf8'));
};

const saveTable = (tableName, data) => {
  const filePath = path.join(DB_DIR, `${tableName}.json`);
  fs.writeFileSync(filePath, JSON.stringify(data, null, 2));
};

module.exports = {
  get: (table, key) => getTable(table)[key],
  set: (table, key, value) => {
    const data = getTable(table);
    data[key] = value;
    saveTable(table, data);
  },
  delete: (table, key) => {
    const data = getTable(table);
    delete data[key];
    saveTable(table, data);
  },
  getAll: (table) => getTable(table)
};
