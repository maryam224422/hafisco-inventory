import fs from 'node:fs';
import process from 'node:process';
import { getApps, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';
import { buildImport } from '../src/api/importShape.js';

const projectId = process.env.FIREBASE_PROJECT_ID || 'hafisco-inventory';
const jsonPath = process.env.IMPORT_JSON;

if (!jsonPath) {
  console.error('Set IMPORT_JSON to the export file.');
  process.exit(1);
}

if (!getApps().length) {
  initializeApp({ projectId });
}

const db = getFirestore();
const auth = getAuth();
const STAFF = [
  { username: 'admin', password: 'admin123', role: 'admin', id: 1, full_name: 'Hafisco Admin' },
  { username: 'manager', password: 'manager123', role: 'manager', id: 2, full_name: 'Hafisco Manager' },
  { username: 'cashier', password: 'cashier123', role: 'cashier', id: 3, full_name: 'Hafisco Cashier' },
];

function emailFor(username) {
  return `${username}@staff.hafisco.app`;
}

async function ensureStaff() {
  for (const person of STAFF) {
    const email = emailFor(person.username);
    let user;
    try {
      user = await auth.getUserByEmail(email);
    } catch (err) {
      if (err.code !== 'auth/user-not-found') throw err;
      user = await auth.createUser({
        uid: `staff-${person.username}`,
        email,
        password: person.password,
        displayName: person.full_name,
      });
    }
    await auth.setCustomUserClaims(user.uid, { role: person.role, staffId: person.id });
    await db.collection('users').doc(user.uid).set({
      id: person.id,
      full_name: person.full_name,
      username: person.username,
      role: person.role,
      is_active: true,
    });
  }
}

async function writeDocs(collectionName, rows, idOf) {
  const chunkSize = 400;
  for (let index = 0; index < rows.length; index += chunkSize) {
    const batch = db.batch();
    for (const row of rows.slice(index, index + chunkSize)) {
      batch.set(db.collection(collectionName).doc(String(idOf(row))), row);
    }
    await batch.commit();
  }
}

async function main() {
  const lock = db.collection('settings').doc('import');
  const existing = await lock.get();
  if (existing.exists && existing.data().status === 'done') {
    const products = await db.collection('products').get();
    console.log(JSON.stringify({ status: 'already-imported', products: products.size }));
    return;
  }

  const bundle = JSON.parse(fs.readFileSync(jsonPath, 'utf8'));
  const data = buildImport(bundle);
  await ensureStaff();
  await writeDocs('categories', data.categories, (row) => row.id);
  await writeDocs('products', data.products, (row) => row.id);
  await writeDocs('branches', data.branches, (row) => row.id);
  await writeDocs('customers', data.customers, (row) => row.id);
  await writeDocs('stockMovements', data.movements, (row) => row.id);
  await writeDocs('sales', data.sales, (row) => row.id);
  await writeDocs('branchStock', data.branchStock, (row) => `${row.product_id}_${row.branch_id}`);
  if (data.company) await db.collection('settings').doc('company').set(data.company);
  await db.collection('settings').doc('counters').set(data.counters);
  await db.collection('settings').doc('invoiceCounter').set(data.invoiceCounter);
  await lock.set({
    status: 'done',
    importedAt: new Date().toISOString(),
    products: data.products.length,
    sales: data.sales.length,
  });
  console.log(JSON.stringify({
    status: 'imported',
    products: data.products.length,
    categories: data.categories.length,
    movements: data.movements.length,
    sales: data.sales.length,
    customers: data.customers.length,
    branchStock: data.branchStock.length,
  }));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
