/* Security rules on the real Firestore emulator:  npx firebase emulators:exec --only firestore --project demo-calcnote "node tests/rules-test.js" */
const fs = require('fs'), path = require('path');
const { initializeTestEnvironment, assertFails, assertSucceeds } = require('@firebase/rules-unit-testing');
const { doc, getDoc, setDoc, updateDoc, deleteDoc, collection, getDocs, query, where, orderBy, limit, writeBatch, setLogLevel } = require('firebase/firestore');
setLogLevel('error');
let pass = 0, fail = 0;
const yes = async (n, p) => { try { await assertSucceeds(p); pass++; console.log('  ✓ ' + n); } catch (e) { fail++; console.log('  ✗ ' + n + '  (should be allowed) ' + (e.code || e.message)); } };
const no = async (n, p) => { try { await assertFails(p); pass++; console.log('  ✓ ' + n); } catch (e) { fail++; console.log('  ✗ ' + n + '  (should be refused) ' + (e.code || e.message)); } };
(async () => {
  const env = await initializeTestEnvironment({ projectId: 'demo-calcnote', firestore: { rules: fs.readFileSync(path.join(__dirname, '..', 'firestore.rules'), 'utf8'), host: '127.0.0.1', port: 8080 } });
  await env.clearFirestore();
  const db = uid => env.authenticatedContext(uid).firestore(); const anon = env.unauthenticatedContext().firestore();
  const O = db('owner'), W = db('ramu'), W2 = db('subhash'), X = db('stranger');
  const S = 'S1', P = (d, ...p) => doc(d, ...p); const now = Date.now();
  const join = (d, uid, code, inv, extra) => { const b = writeBatch(d); b.set(P(d, 'shops', S, 'members', uid), Object.assign({ role: inv.role, name: inv.name, perms: inv.perms, code, active: true, joinedAt: now }, extra || {})); b.update(P(d, 'invites', code), { active: false, usedBy: uid, usedAt: now }); return b.commit(); };
  const invite = async (code, o) => { const v = Object.assign({ shop: S, role: 'worker', name: 'Ramu', perms: { khataView: true, khataBalance: true }, active: true, exp: now + 36e5 }, o || {}); const b = writeBatch(O); b.set(P(O, 'invites', code), v); b.set(P(O, 'shops', S, 'codes', code), v); await b.commit(); return v; };

  console.log('\nShop and owner');
  await no('nobody signed out can make a shop', setDoc(P(anon, 'shops', S), { creator: 'x' }));
  await no('a shop cannot be made in someone else’s name', setDoc(P(X, 'shops', 'S9'), { creator: 'owner' }));
  await yes('owner makes the shop', setDoc(P(O, 'shops', S), { creator: 'owner', name: 'Dukaan' }));
  await no('a stranger cannot make himself owner', setDoc(P(X, 'shops', S, 'members', 'stranger'), { role: 'owner', active: true }));
  await yes('the creator becomes the first owner', setDoc(P(O, 'shops', S, 'members', 'owner'), { role: 'owner', name: 'Owner', active: true, perms: {} }));
  await no('the creator field cannot be changed', updateDoc(P(O, 'shops', S), { creator: 'stranger' }));
  await no('a stranger cannot read the shop', getDoc(P(X, 'shops', S)));

  console.log('\nCodes: one code = one phone');
  const inv = await invite('AAAA-1111');
  await no('a stranger cannot make a code', setDoc(P(X, 'invites', 'ZZZZ-9999'), { shop: S, role: 'owner', perms: {}, active: true }));
  await no('codes cannot be listed', getDocs(collection(X, 'invites')));
  await no('joining without using up the code is refused', setDoc(P(W, 'shops', S, 'members', 'ramu'), { role: 'worker', name: 'Ramu', perms: inv.perms, code: 'AAAA-1111', active: true }));
  await no('joining with a bigger role is refused', join(W, 'ramu', 'AAAA-1111', inv, { role: 'owner' }));
  await no('joining with more permissions is refused', join(W, 'ramu', 'AAAA-1111', inv, { perms: { khataView: true, khataBalance: true, publish: true } }));
  await yes('Ramu joins with the code', join(W, 'ramu', 'AAAA-1111', inv));
  await no('the same code does not work on a second phone', join(X, 'stranger', 'AAAA-1111', inv));
  const old = await invite('BBBB-2222', { name: 'Subhash', exp: now - 1000 });
  await no('an expired code is refused', join(W2, 'subhash', 'BBBB-2222', old));
  const inv3 = await invite('CCCC-3333', { name: 'Subhash', perms: { khataView: false } });
  await yes('Subhash joins (khata switched off)', join(W2, 'subhash', 'CCCC-3333', inv3));

  console.log('\nWhat a worker may change about himself');
  await yes('last seen / version', updateDoc(P(W, 'shops', S, 'members', 'ramu'), { lastSeen: now, device: 'x', ver: 50 }));
  await no('own permissions', updateDoc(P(W, 'shops', S, 'members', 'ramu'), { perms: { publish: true } }));
  await no('own role', updateDoc(P(W, 'shops', S, 'members', 'ramu'), { role: 'owner' }));
  await no('another worker', updateDoc(P(W, 'shops', S, 'members', 'subhash'), { active: false }));
  await no('read another worker’s record', getDoc(P(W, 'shops', S, 'members', 'subhash')));
  await no('list the team', getDocs(collection(W, 'shops', S, 'members')));
  await yes('owner lists the team', getDocs(collection(O, 'shops', S, 'members')));
  await yes('owner changes a worker’s permissions', updateDoc(P(O, 'shops', S, 'members', 'subhash'), { name: 'Subhash K' }));

  console.log('\nKhata');
  await yes('owner writes the khata', setDoc(P(O, 'shops', S, 'kh', 'meta'), { p: { a: { name: 'Gopi', phone: '98' } } }));
  await yes('owner writes entries', setDoc(P(O, 'shops', S, 'kh', 'e_2026_12_c'), { e: { x: { amount: 5 } } }));
  await yes('owner writes the names', setDoc(P(O, 'shops', S, 'kh', 'names'), { n: { a: { name: 'Gopi' } } }));
  await yes('Ramu (khata on) reads all of it', getDocs(collection(W, 'shops', S, 'kh')));
  await no('Ramu cannot write an entry', updateDoc(P(W, 'shops', S, 'kh', 'e_2026_12_c'), { 'e.y': { amount: 1 } }));
  await no('Ramu cannot delete the khata', deleteDoc(P(W, 'shops', S, 'kh', 'meta')));
  await yes('Subhash (khata off) reads the names', getDoc(P(W2, 'shops', S, 'kh', 'names')));
  await yes('… and, while old phones are still around, kh/meta', getDoc(P(W2, 'shops', S, 'kh', 'meta')));
  await no('… but no entries', getDoc(P(W2, 'shops', S, 'kh', 'e_2026_12_c')));
  await updateDoc(P(O, 'shops', S), { minVer: 50 });
  await no('all phones on 5.0: Subhash cannot read kh/meta (numbers, opening balances)', getDoc(P(W2, 'shops', S, 'kh', 'meta')));
  await yes('all phones on 5.0: names still readable', getDoc(P(W2, 'shops', S, 'kh', 'names')));
  await yes('all phones on 5.0: Ramu still reads the khata', getDocs(collection(W, 'shops', S, 'kh')));
  await updateDoc(P(O, 'shops', S, 'members', 'ramu'), { perms: { khataView: true, khataBalance: false } });
  await no('balances switched off → entries refused by the server too', getDoc(P(W, 'shops', S, 'kh', 'e_2026_12_c')));
  await updateDoc(P(O, 'shops', S, 'members', 'ramu'), { perms: {} });
  await yes('no permission stored = default (visible)', getDocs(collection(W, 'shops', S, 'kh')));
  await no('a stranger reads nothing', getDoc(P(X, 'shops', S, 'kh', 'names')));

  console.log('\nNotes');
  await yes('Ramu writes his note', setDoc(P(W, 'shops', S, 'notes', 'n1'), { own: 'ramu', m: {}, s: {} }));
  await no('Ramu cannot write a note as Subhash', setDoc(P(W, 'shops', S, 'notes', 'n2'), { own: 'subhash' }));
  await no('Subhash cannot read Ramu’s note', getDoc(P(W2, 'shops', S, 'notes', 'n1')));
  await no('Subhash cannot change it', updateDoc(P(W2, 'shops', S, 'notes', 'n1'), { own: 'subhash' }));
  await no('Ramu cannot give it away', updateDoc(P(W, 'shops', S, 'notes', 'n1'), { own: 'subhash' }));
  await yes('Ramu lists his own', getDocs(query(collection(W, 'shops', S, 'notes'), where('own', '==', 'ramu'))));
  await no('Ramu cannot list all', getDocs(collection(W, 'shops', S, 'notes')));
  await yes('owner lists all', getDocs(collection(O, 'shops', S, 'notes')));

  console.log('\nWorker page, cash, activity');
  await yes('Ramu writes his own work page', setDoc(P(W, 'shops', S, 'work', 'ramu'), { wada: {} }));
  await no('Ramu cannot write Subhash’s', setDoc(P(W, 'shops', S, 'work', 'subhash'), { wada: {} }));
  await no('Subhash cannot read Ramu’s', getDoc(P(W2, 'shops', S, 'work', 'ramu')));
  await yes('owner reads it', getDocs(collection(O, 'shops', S, 'work')));
  await yes('owner notes cash handed over', setDoc(P(O, 'shops', S, 'cash', 'ramu'), { h: { a: { a: 500 } } }));
  await yes('Ramu sees his own', getDoc(P(W, 'shops', S, 'cash', 'ramu')));
  await no('Ramu cannot change it', updateDoc(P(W, 'shops', S, 'cash', 'ramu'), { 'h.a': { a: 5000 } }));
  await no('Subhash cannot see Ramu’s cash', getDoc(P(W2, 'shops', S, 'cash', 'ramu')));
  await yes('Ramu adds to the activity list', setDoc(P(W, 'shops', S, 'log', 'l1'), { uid: 'ramu', who: 'Ramu', at: now, ev: [{ k: 'x' }] }));
  await no('Ramu cannot add in another name', setDoc(P(W, 'shops', S, 'log', 'l2'), { uid: 'subhash', who: 'S', at: now, ev: [] }));
  await no('Ramu cannot change what he did', updateDoc(P(W, 'shops', S, 'log', 'l1'), { ev: [] }));
  await no('Ramu cannot delete it', deleteDoc(P(W, 'shops', S, 'log', 'l1')));
  await no('Ramu cannot read the list', getDocs(collection(W, 'shops', S, 'log')));
  await yes('owner reads the newest', getDocs(query(collection(O, 'shops', S, 'log'), where('at', '>', now - 1e6), orderBy('at', 'desc'), limit(50))));

  console.log('\nCustomer page');
  await yes('owner puts a statement online', setDoc(P(O, 'pub', 'abcdef123456'), { sh: S, j: '{}', at: now }));
  await no('a short id is refused', setDoc(P(O, 'pub', 'abc'), { sh: S, j: '{}' }));
  await no('Ramu cannot write one', setDoc(P(W, 'pub', 'abcdef999999'), { sh: S, j: '{}' }));
  await no('a stranger cannot write one', setDoc(P(X, 'pub', 'abcdef999999'), { sh: S, j: '{}' }));
  await no('a stranger cannot change it (wrong UPI id!)', updateDoc(P(X, 'pub', 'abcdef123456'), { j: '{"u":"thief@upi"}' }));
  await yes('the customer opens it without any login', getDoc(P(anon, 'pub', 'abcdef123456')));
  await no('statements cannot be listed', getDocs(collection(anon, 'pub')));

  console.log('\nRemoved phone');
  await yes('owner removes Ramu', updateDoc(P(O, 'shops', S, 'members', 'ramu'), { active: false }));
  await no('Ramu reads no khata any more', getDoc(P(W, 'shops', S, 'kh', 'names')));
  await no('Ramu writes no note any more', setDoc(P(W, 'shops', S, 'notes', 'n9'), { own: 'ramu' }));
  await no('Ramu cannot switch himself on again', updateDoc(P(W, 'shops', S, 'members', 'ramu'), { active: true }));
  const inv4 = await invite('DDDD-4444');
  await yes('with a new code from the owner he can come back', join(W, 'ramu', 'DDDD-4444', inv4));
  await yes('… and works again', getDoc(P(W, 'shops', S, 'kh', 'names')));

  await env.cleanup();
  console.log(`\nRULES PASS ${pass}  FAIL ${fail}`); process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
