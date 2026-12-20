// MakAgenda – parrainage : 1 mois offert (9,95 €) au filleul et au parrain
// au premier paiement réussi du filleul. Crédit déposé sur le solde client Stripe.
const {onDocumentWritten} = require('firebase-functions/v2/firestore');
const {setGlobalOptions, logger} = require('firebase-functions/v2');
const admin = require('firebase-admin');
const {SecretManagerServiceClient} = require('@google-cloud/secret-manager');

admin.initializeApp();
setGlobalOptions({region: 'europe-west1', maxInstances: 5});
const db = admin.firestore();
const CREDIT = 995; // centimes
const SECRET = 'projects/monapp-a8f53/secrets/firestore-stripe-payments-STRIPE_API_KEY/versions/latest';
const ACTIVE = ['active', 'trialing', 'past_due'];

let stripeP = null;
function stripe() {
  if (!stripeP) stripeP = (async () => {
    const [v] = await new SecretManagerServiceClient().accessSecretVersion({name: SECRET});
    return require('stripe')(v.payload.data.toString().trim());
  })().catch(e => { stripeP = null; throw e; });
  return stripeP;
}

async function credit(uid, description, key) {
  const c = await db.doc(`customers/${uid}`).get();
  const sid = c.exists && c.data().stripeId;
  if (!sid) return false;
  const s = await stripe();
  await s.customers.createBalanceTransaction(sid, {amount: -CREDIT, currency: 'eur', description}, {idempotencyKey: key});
  return true;
}

async function isSubscribed(uid) {
  const q = await db.collection(`customers/${uid}/subscriptions`).where('status', 'in', ACTIVE).limit(1).get();
  return !q.empty;
}

// Crédits de parrain mis en attente parce qu'il n'était pas encore abonné
async function applyWaiting(uid) {
  const q = await db.collection('refRewards').where('parrain', '==', uid).where('parrainSt', '==', 'waiting').get();
  if (q.empty || !(await isSubscribed(uid))) return;
  for (const d of q.docs) {
    if (await credit(uid, 'Parrainage MakAgenda : mois offert (ami abonné)', `ref-p-${d.id}`)) {
      await d.ref.update({parrainSt: 'credited', parrainAt: Date.now()});
      logger.info('parrain crédité (attente)', {parrain: uid, filleul: d.id});
    }
  }
}

exports.refPayment = onDocumentWritten('customers/{uid}/payments/{pid}', async (ev) => {
  const after = ev.data && ev.data.after && ev.data.after.exists ? ev.data.after.data() : null;
  const before = ev.data && ev.data.before && ev.data.before.exists ? ev.data.before.data() : null;
  if (!after || after.status !== 'succeeded' || !(after.amount_received > 0)) return;
  if (before && before.status === 'succeeded') return;
  const uid = ev.params.uid;

  await applyWaiting(uid).catch(e => logger.error('applyWaiting', e));

  const ent = await db.doc(`ent/${uid}`).get();
  const code = ent.exists && ent.data().referredBy;
  if (!code) return;
  // seulement au tout premier paiement réussi
  const paid = await db.collection(`customers/${uid}/payments`).where('status', '==', 'succeeded').get();
  if (paid.docs.filter(d => (d.data().amount_received || 0) > 0).length !== 1) return;
  const ref = await db.doc(`ref/${code}`).get();
  const parrain = ref.exists && ref.data().uid;
  if (!parrain || parrain === uid) return;

  const rr = db.doc(`refRewards/${uid}`);
  const fresh = await db.runTransaction(async t => {
    if ((await t.get(rr)).exists) return false;
    t.set(rr, {parrain, code, at: Date.now(), filleulSt: 'pending', parrainSt: 'pending'});
    return true;
  });
  if (!fresh) return;

  await credit(uid, 'Parrainage MakAgenda : 2e mois offert', `ref-f-${uid}`);
  await rr.update({filleulSt: 'credited'});
  if (await isSubscribed(parrain)) {
    await credit(parrain, 'Parrainage MakAgenda : mois offert (ami abonné)', `ref-p-${uid}`);
    await rr.update({parrainSt: 'credited', parrainAt: Date.now()});
  } else {
    await rr.update({parrainSt: 'waiting'});
  }
  await db.doc(`ref/${code}`).set({count: admin.firestore.FieldValue.increment(1)}, {merge: true});
  logger.info('parrainage récompensé', {filleul: uid, parrain});
});

// Quand un parrain s'abonne, on lui verse les mois qu'il avait en attente
exports.refSubscribed = onDocumentWritten('customers/{uid}/subscriptions/{sid}', async (ev) => {
  const after = ev.data && ev.data.after && ev.data.after.exists ? ev.data.after.data() : null;
  if (!after || !ACTIVE.includes(after.status)) return;
  await applyWaiting(ev.params.uid);
});
