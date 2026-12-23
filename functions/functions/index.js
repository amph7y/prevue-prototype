/**
 * Import function triggers from their respective submodules:
 *
 * const {onCall} = require("firebase-functions/v2/https");
 * const {onDocumentWritten} = require("firebase-functions/v2/firestore");
 *
 * See a full list of supported triggers at https://firebase.google.com/docs/functions
 */

const {setGlobalOptions} = require("firebase-functions");
const {onRequest} = require("firebase-functions/https");
const logger = require("firebase-functions/logger");
const fetch = require('node-fetch');
const functions = require('firebase-functions');
const nodemailer = require('nodemailer');
const {
  ValidationError,
  validateGeminiRequest,
  validatePubMedRequest,
  validateElsevierRequest,
  validateCoreRequest,
  validateSemanticScholarRequest,
  validateCreateUserRequest,
  validateUpdateUserAccessRequest,
  validateDeleteUserRequest,
  validateConceptTaskRequest,
} = require('./validation');
const {
  AiResponseError,
  buildConceptTaskPrompt,
  readConceptTaskResult,
  splitKeywordTask,
  mergeKeywordResults,
} = require('./conceptTasks');
const { HttpError, createAccess, readAllowedOrigins } = require('./access');
const { createPromoService } = require('./promoCodes');
const { createWaitlistService } = require('./waitlist');
const { createTimedFetch } = require('./timedFetch');

// Only ReVue's own websites may call the functions from a browser (the list is in access.js;
// ALLOWED_ORIGINS replaces it). This is an extra layer: the sign-in checks are the protection.
const cors = require('cors')({ origin: readAllowedOrigins(process.env.ALLOWED_ORIGINS) });

// For cost control, you can set the maximum number of containers that can be
// running at the same time. This helps mitigate the impact of unexpected
// traffic spikes by instead downgrading performance. This limit is a
// per-function limit. You can override the limit for each function using the
// `maxInstances` option in the function's options, e.g.
// `onRequest({ maxInstances: 5 }, (req, res) => { ... })`.
// NOTE: setGlobalOptions does not apply to functions using the v1 API. V1
// functions should each use functions.runWith({ maxInstances: 10 }) instead.
// In the v1 API, each function can only serve one request per container, so
// this will be the maximum concurrent request count.
setGlobalOptions({ maxInstances: 10 });

// Create and deploy your first functions
// https://firebase.google.com/docs/functions/get-started

// exports.helloWorld = onRequest((request, response) => {
//   logger.info("Hello logs!", {structuredData: true});
//   response.send("Hello from Firebase!");
// });

// ---------- Safe request handling ----------

// Only accept the HTTP method the app actually uses
const allowMethod = (req, res, method) => {
  if (req.method === method) return true;
  res.set('Allow', method);
  res.status(405).json({ error: 'Method not allowed' });
  return false;
};

// Send a safe error to the browser. Details stay in the server logs only.
const sendError = (res, error, context) => {
  if (error instanceof ValidationError || error instanceof HttpError || error instanceof AiResponseError) {
    if (error.retryAfterSeconds) res.set('Retry-After', String(error.retryAfterSeconds));
    return res.status(error.status).json({
      error: error.message,
      ...(error.code && { code: error.code }),
      ...(error.retryAfterSeconds && { retryAfterSeconds: error.retryAfterSeconds }),
    });
  }
  logger.error(`${context} failed`, { name: error?.name, message: error?.message });
  return res.status(500).json({ error: 'Something went wrong. Please try again.' });
};

const readErrorBody = (response) => response.text().catch(() => '');

// Turn an error from an outside service into a safe error.
// The service's reply is logged on the server (shortened), never sent to the browser.
const upstreamError = (serviceName, status, bodyText) => {
  logger.error(`${serviceName} returned an error`, { status, body: String(bodyText || '').slice(0, 500) });
  if (status === 429) {
    return new HttpError(429, `${serviceName} is busy right now (Too Many Requests). Please try again shortly.`);
  }
  return new HttpError(502, `${serviceName} is not available right now. Please try again later.`);
};

// Escape text before putting it inside an HTML email
const escapeHtml = (value) => String(value)
  .replace(/&/g, '&amp;')
  .replace(/</g, '&lt;')
  .replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;')
  .replace(/'/g, '&#39;');

const admin = require('firebase-admin');
const { FieldValue } = require('firebase-admin/firestore');

// Initialize Firebase Admin if not already initialized
if (!admin.apps.length) {
  admin.initializeApp();
}
const db = admin.firestore();

// Sign-in, plan and usage checks for the AI and search functions
const access = createAccess({ db, auth: admin.auth() });
const promo = createPromoService({ db });
const waitlist = createWaitlistService({ db });

// Settings for the AI functions. Few copies, because each call costs money. Each copy
// serves several requests at once: they spend their time waiting for the AI, and with
// one request per copy, three slow replies were enough to stop the function answering.
// Serving more than one request at a time needs a whole CPU.
const AI_FUNCTION_OPTIONS = Object.freeze({ maxInstances: 3, concurrency: 10, cpu: 1 });

// How long to wait for one AI reply. Each is shorter than its function's own limit.
const timedFetch = createTimedFetch(fetch);
const GEMINI_TIMEOUT_MS = 45000; // the Gemini function has the default 60 seconds
const FANAR_TIMEOUT_MS = 50000; // a keyword group and its retry fit in the Fanar function's 2 minutes

exports.callGeminiApi = functions.https.onRequest({
  ...AI_FUNCTION_OPTIONS, secrets: ["GEMINI_API_KEY"]
}, (req, res) => {
  return cors(req, res, async () => {
    if (!allowMethod(req, res, 'POST')) return;
    try {
      const caller = await access.authorize(req, 'gemini');
      const { prompt } = validateGeminiRequest(req.body);
      await access.consume(caller);

      // The API key goes in a header, not in the URL, so it can't leak through error messages or logs
      const apiUrl = 'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent';

      const payload = {
        contents: [{ role: "user", parts: [{ text: prompt }] }],
        // The reply limit includes the model's thinking, so thinking has its own smaller limit
        generationConfig: {
          responseMimeType: "application/json",
          maxOutputTokens: 4096,
          thinkingConfig: { thinkingBudget: 1024 }
        }
      };

      const result = await timedFetch(apiUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': process.env.GEMINI_API_KEY
        },
        body: JSON.stringify(payload)
      }, { timeoutMs: GEMINI_TIMEOUT_MS, service: 'The AI service' }, async (response) => {
        if (!response.ok) {
          throw upstreamError('The AI service', response.status, await readErrorBody(response));
        }
        return response.json();
      });
      const text = result?.candidates?.[0]?.content?.parts?.[0]?.text;

      let parsedResult;
      try {
        parsedResult = JSON.parse(text);
      } catch (parseError) {
        // Log only the size: the AI's answer can contain users' research content
        logger.error('Failed to parse Gemini API response', { length: typeof text === 'string' ? text.length : 0 });
        throw new HttpError(502, 'The AI returned an invalid response format.');
      }
      res.json(parsedResult);
    } catch (error) {
      sendError(res, error, 'Gemini request');
    }
  });
});

exports.searchCore = functions.https.onRequest({
    secrets: ["CORE_API_KEY"]
  }, (req, res) => {
  return cors(req, res, async () => {
    if (!allowMethod(req, res, 'POST')) return;
    try {
      const caller = await access.authorize(req, 'core');
      const { query, limit, offset } = validateCoreRequest(req.body);
      await access.consume(caller);

      const response = await fetch('https://api.core.ac.uk/v3/search/works', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${process.env.CORE_API_KEY}`
        },
        body: JSON.stringify({
          q: query,
          // Fixed list: the app always sends this same list
          exclude: ['fullText', 'links', 'outputs'],
          limit: limit,
          offset: offset,
          entity_type: "works"
        })
      });

      if (!response.ok) {
        throw upstreamError('CORE', response.status, await readErrorBody(response));
      }

      const data = await response.json();
      res.json(data);
    } catch (error) {
      sendError(res, error, 'CORE search');
    }
  });
});

exports.searchPubMed = functions.https.onRequest({
    secrets: ["PUBMED_API_KEY"]
  }, (req, res) => {
  return cors(req, res, async () => {
    if (!allowMethod(req, res, 'POST')) return;
    try {
      const caller = await access.authorize(req, 'pubmed');
      // Only known PubMed endpoints and parameters are accepted
      const { endpoint, params } = validatePubMedRequest(req.body);
      await access.consume(caller);

      // The API key goes in the request body only, never in the URL
      const url = `https://eutils.ncbi.nlm.nih.gov/entrez/eutils/${endpoint}`;

      const response = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({...params, 'api_key': process.env.PUBMED_API_KEY})
      });

      if (!response.ok) {
        throw upstreamError('PubMed', response.status, await readErrorBody(response));
      }

      const data = await response.json();
      res.json(data);
    } catch (error) {
      sendError(res, error, 'PubMed search');
    }
  });
});

exports.searchElsevier = functions.https.onRequest({
    secrets: ["ELSEVIER_API_KEY"]
  }, (req, res) => {
  return cors(req, res, async () => {
    if (!allowMethod(req, res, 'POST')) return;
    try {
      const caller = await access.authorize(req, 'elsevier');
      // dbKey becomes part of the URL, so only 'scopus' and 'embase' are accepted
      const { dbKey, query, limit, offset } = validateElsevierRequest(req.body);
      await access.consume(caller);

      // The API key goes in a header, not in the URL
      const url = `https://api.elsevier.com/content/search/${dbKey}?query=${encodeURIComponent(query)}&count=${limit}&start=${offset}`;

      const response = await fetch(url, {
        headers: {
          'Accept': 'application/json',
          'X-ELS-APIKey': process.env.ELSEVIER_API_KEY
        }
      });

      if (!response.ok) {
        throw upstreamError('Scopus/Embase', response.status, await readErrorBody(response));
      }

      const data = await response.json();
      res.json(data);
    } catch (error) {
      sendError(res, error, 'Elsevier search');
    }
  });
});

// Semantic Scholar proxy to avoid CORS and centralize rate limiting
exports.searchSemanticScholar = functions.https.onRequest({
  secrets: ["SEMANTIC_SCHOLAR_API_KEY"]
}, (req, res) => {
  return cors(req, res, async () => {
    if (!allowMethod(req, res, 'POST')) return;
    try {
      const caller = await access.authorize(req, 'semanticScholar');
      const { query, limit, offset } = validateSemanticScholarRequest(req.body);
      await access.consume(caller);

      // Fixed field list: the app always asks for these same fields
      const fields = 'paperId,title,authors,year,citationCount,referenceCount,isOpenAccess,venue,abstract,url,fieldsOfStudy,externalIds';
      const params = new URLSearchParams({
        query: query,
        fields: fields,
        limit: String(limit),
        offset: String(offset)
      });

      const url = `https://api.semanticscholar.org/graph/v1/paper/search?${params.toString()}`;
      const headers = { 'Accept': 'application/json' };
      // if (process.env.SEMANTIC_SCHOLAR_API_KEY) {
      //   headers['x-api-key'] = process.env.SEMANTIC_SCHOLAR_API_KEY;
      // }

      // Retry a few times on "Too Many Requests", but finish well within the
      // function's time limit (the app also retries on its own)
      const maxAttempts = 4;
      const maxDelayMs = 10000;
      let apiResponse = null;
      for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
        // Log sizes only: the search text can reveal a user's research topic
        logger.info('SemanticScholar proxy request', { queryLength: query.length, limit, offset, attempt });
        apiResponse = await fetch(url, { headers });
        if (apiResponse.status !== 429 || attempt === maxAttempts - 1) break;

        const retryAfterSeconds = Number(apiResponse.headers.get('retry-after'));
        const baseDelayMs = retryAfterSeconds > 0
          ? Math.min(maxDelayMs, retryAfterSeconds * 1000)
          : Math.min(maxDelayMs, 2000 * Math.pow(2, attempt));
        const jitter = Math.floor(Math.random() * 1000);
        logger.warn('SemanticScholar returned 429, will retry', { attempt, baseDelayMs, jitter });
        await new Promise(r => setTimeout(r, baseDelayMs + jitter));
      }

      if (!apiResponse.ok) {
        const errorText = await readErrorBody(apiResponse);
        // End of the results: the app treats this as "no more results"
        if (apiResponse.status === 400 && /not available/i.test(errorText)) {
          return res.status(400).json({ error: 'Requested results are not available.' });
        }
        // A final 429 is passed on as 429 (never as a 500); other errors become a safe 502
        throw upstreamError('Semantic Scholar', apiResponse.status, errorText);
      }

      const data = await apiResponse.json();
      logger.info('SemanticScholar proxy response', { status: apiResponse.status, total: data?.total, count: data?.data?.length });
      res.set('Cache-Control', 'private, no-store');
      res.json(data);
    } catch (error) {
      sendError(res, error, 'Semantic Scholar search');
    }
  });
});


// Admin functions for user management
// Helper to create SMTP transporter at request time (secrets available only then)
const createSmtpTransport = () => {
  const host = process.env.SMTP_HOST;
  const user = process.env.SMTP_USER;
  const pass = process.env.SMTP_PASS;
  if (!host || !user || !pass) {
    return null;
  }
  // Accept common truthy values for secure
  const secureEnv = (process.env.SMTP_SECURE || '').toString().toLowerCase();
  const secure = secureEnv === 'true' || secureEnv === '1' || secureEnv === 'yes';
  const port = Number(process.env.SMTP_PORT || (secure ? 465 : 587));
  try {
    return nodemailer.createTransport({
      host,
      port,
      secure,
      auth: { user, pass },
    });
  } catch (e) {
    console.warn('Failed to build SMTP transporter:', e);
    return null;
  }
};

// Helper function to verify admin access
const verifyAdminAccess = async (req) => {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    throw new HttpError(401, 'No authorization token provided');
  }

  const token = authHeader.split('Bearer ')[1];
  let decodedToken;
  try {
    decodedToken = await admin.auth().verifyIdToken(token);
  } catch (error) {
    throw new HttpError(401, 'Your session is invalid or has expired. Please sign in again.');
  }

  // Check if user is admin
  const userDoc = await db.collection('users').doc(decodedToken.uid).get();
  if (!userDoc.exists || userDoc.data().role !== 'admin') {
    throw new HttpError(403, 'Insufficient permissions');
  }

  return decodedToken;
};

// Clear, safe messages for common admin errors (shown in the admin dashboard)
const ADMIN_ERROR_MESSAGES = new Map([
  ['auth/email-already-exists', [409, 'A user with this email already exists.']],
  ['auth/invalid-email', [400, 'Email is invalid']],
  ['auth/invalid-password', [400, 'Password must be 8+ chars with upper, lower, number, symbol']],
  ['auth/user-not-found', [404, 'User not found.']],
]);

const toAdminError = (error) => {
  const known = ADMIN_ERROR_MESSAGES.get(error?.code);
  if (known) return new HttpError(known[0], known[1]);
  // Firestore "not found" when updating a user that doesn't exist
  if (error?.code === 5 || error?.code === 'not-found') return new HttpError(404, 'User not found.');
  return error;
};

// Get all users
exports.getUsers = functions.https.onRequest((req, res) => {
  return cors(req, res, async () => {
    if (!allowMethod(req, res, 'GET')) return;
    try {
      await verifyAdminAccess(req);
      
      const usersSnapshot = await db.collection('users').get();
      const users = [];
      
      usersSnapshot.forEach(doc => {
        const userData = doc.data();
        users.push({
          id: doc.id,
          email: userData.email || '',
          displayName: userData.displayName || '',
          role: userData.role || 'user',
          accessLevel: userData.accessLevel || 'free',
          createdAt: userData.createdAt || null,
          lastLoginAt: userData.lastLoginAt || null,
          isActive: userData.isActive !== false
        });
      });
      
      res.json({ users });
    } catch (error) {
      sendError(res, error, 'Get users');
    }
  });
});

// Create user
exports.createUser = functions.https.onRequest({
  secrets: [
    "SMTP_HOST",
    "SMTP_PORT",
    "SMTP_USER",
    "SMTP_PASS",
    "SMTP_FROM",
    "SMTP_SECURE",
  ]
}, (req, res) => {
  return cors(req, res, async () => {
    if (!allowMethod(req, res, 'POST')) return;
    try {
      await verifyAdminAccess(req);

      // Check the input on the server too (same rules as the create-user form)
      const { email, password, displayName, accessLevel, role } = validateCreateUserRequest(req.body);

      // Create user in Firebase Auth
      const userRecord = await admin.auth().createUser({
        email,
        password,
        ...(displayName ? { displayName } : {})
      });

      // Generate a verification link
      const fallbackUrl = 'https://easyrevue.com/#';
      const actionCodeSettings = {
        url: fallbackUrl,
        handleCodeInApp: false
      };
      const verificationLink = await admin.auth().generateEmailVerificationLink(email, actionCodeSettings);

      // Send email via SMTP if transporter is configured
      const mailTransporter = createSmtpTransport();
      if (mailTransporter) {
        try {
          const fromAddress = process.env.SMTP_FROM || process.env.SMTP_USER;
          await mailTransporter.sendMail({
            from: fromAddress,
            to: email,
            subject: 'Verify your ReVue account',
            html: `
              <div style="font-family: Arial, sans-serif; line-height: 1.6;">
                <h2>Welcome to ReVue</h2>
                <p>Hello${displayName ? ' ' + escapeHtml(displayName) : ''},</p>
                <p>An administrator created an account for you. Please verify your email to activate your account:</p>
                <p><a href="${verificationLink}" style="display:inline-block;padding:10px 16px;background:#2563eb;color:#fff;text-decoration:none;border-radius:6px">Verify Email</a></p>
                <p>Or copy and paste this link into your browser:</p>
                <p><a href="${verificationLink}">${verificationLink}</a></p>
              </div>
            `,
            text: `Hello${displayName ? ' ' + displayName : ''},\n\nAn administrator created an account for you. Verify your email to activate: ${verificationLink}\n\nIf you did not expect this, you can ignore this message.`
          });
        } catch (mailError) {
          console.warn('Failed to send verification email via SMTP:', mailError);
        }
      } else {
        console.warn('Mail transporter is not configured.');
      }

      // Create Firestore document
      await db.collection('users').doc(userRecord.uid).set({
        email,
        displayName: displayName || '',
        role,
        accessLevel,
        createdAt: FieldValue.serverTimestamp(),
        isActive: true,
        verifyEmail: false
      });

      res.json({
        success: true,
        message: (process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS)
          ? 'User created and verification email sent.'
          : 'User created; verification link generated (email not sent: SMTP not configured).',
        user: {
          id: userRecord.uid,
          email: userRecord.email,
          displayName: userRecord.displayName,
          role,
          accessLevel
        }
      });
    } catch (error) {
      sendError(res, toAdminError(error), 'Create user');
    }
  });
});

// Update user access level
exports.updateUserAccess = functions.https.onRequest((req, res) => {
  return cors(req, res, async () => {
    if (!allowMethod(req, res, 'POST')) return;
    try {
      await verifyAdminAccess(req);
      
      // Only known plans ('free', 'premium') and roles ('user', 'admin') are accepted
      const { userId, update: updateData } = validateUpdateUserAccessRequest(req.body);

      await db.collection('users').doc(userId).update(updateData);

      res.json({ success: true });
    } catch (error) {
      sendError(res, toAdminError(error), 'Update user access');
    }
  });
});

// Delete user
exports.deleteUser = functions.https.onRequest((req, res) => {
  return cors(req, res, async () => {
    if (!allowMethod(req, res, 'POST')) return;
    try {
      await verifyAdminAccess(req);
      
      const { userId } = validateDeleteUserRequest(req.body);

      // Delete from Firebase Auth
      await admin.auth().deleteUser(userId);
      
      // Delete from Firestore
      await db.collection('users').doc(userId).delete();

      res.json({ success: true });
    } catch (error) {
      sendError(res, toAdminError(error), 'Delete user');
    }
  });
});



// Admin-only backfill to enforce Firestore users schema for existing Auth users
exports.backfillUsersSchema = functions.https.onRequest((req, res) => {
  return cors(req, res, async () => {
    if (!allowMethod(req, res, 'POST')) return;
    try {
      await verifyAdminAccess(req); 
      const results = { created: 0, updated: 0, checked: 0, errors: 0, errorSamples: [] };

      
      const safeTimestamp = (date) => {
  if (date instanceof Date && !isNaN(date.getTime())) {
    return date; 
  }
  return null;
};


      const processPage = async (nextPageToken) => {
        const listResult = await admin.auth().listUsers(1000, nextPageToken);

        for (const userRecord of listResult.users) {
          try {
            results.checked += 1;
            const uid = userRecord.uid;
            const userDocRef = db.collection('users').doc(uid);
            const userDoc = await userDocRef.get();

            const authEmail = userRecord.email || '';
            const authDisplayName = userRecord.displayName || '';

            const createdAtDate = userRecord.metadata?.creationTime
              ? new Date(userRecord.metadata.creationTime)
              : null;
            const lastLoginDate = userRecord.metadata?.lastSignInTime
              ? new Date(userRecord.metadata.lastSignInTime)
              : null;
              
            const createdAt = safeTimestamp(createdAtDate);
            const lastLoginAt = safeTimestamp(lastLoginDate);

            if (!userDoc.exists) {
              await userDocRef.set({
                email: authEmail,
                displayName: authDisplayName,
                role: 'user',
                accessLevel: 'free',
                createdAt: createdAt || admin.firestore.Timestamp.now(),
                lastLoginAt: lastLoginAt || null,
                isActive: true,
                verifyEmail: !!userRecord.emailVerified
              }, { merge: true });
              results.created += 1;
            } else {
              const data = userDoc.data() || {};
              const updateData = {};

              if (!data.email && authEmail) updateData.email = authEmail;
              if (!data.displayName && authDisplayName) updateData.displayName = authDisplayName;
              if (!data.role) updateData.role = 'user';
              if (!data.accessLevel) updateData.accessLevel = 'free';
              if (!data.createdAt) updateData.createdAt = createdAt || admin.firestore.Timestamp.now();
              if (!data.lastLoginAt && lastLoginAt) updateData.lastLoginAt = lastLoginAt;
              if (data.isActive === undefined) updateData.isActive = true;
              if (data.verifyEmail === undefined) updateData.verifyEmail = !!userRecord.emailVerified;

              if (Object.keys(updateData).length > 0) {
                await userDocRef.set(updateData, { merge: true });
                results.updated += 1;
              }
            }
          } catch (e) {
            console.error('Backfill error for user', userRecord.uid, e);
            results.errors += 1;
            if (results.errorSamples.length < 10) {
              results.errorSamples.push({ uid: userRecord.uid, message: e?.message || String(e) });
            }
          }
        }

        if (listResult.pageToken) {
          await processPage(listResult.pageToken);
        }
      };

      await processPage();

      res.json({ success: true, ...results });
    } catch (error) {
      sendError(res, error, 'Backfill users schema');
    }
  });
});

// Health check function
// The signed-in user's plan and when premium ends, for the website to show.
// The real checks happen in each function through access.authorize().
exports.getMyPlan = functions.https.onRequest((req, res) => {
  return cors(req, res, async () => {
    if (!allowMethod(req, res, 'POST')) return;
    try {
      res.json(await access.planFor(req));
    } catch (error) {
      sendError(res, error, 'Plan lookup');
    }
  });
});

// ---------- Promo codes (see promoCodes.js) ----------

// A signed-in user redeems a code. Every try is counted, so codes can't be guessed.
exports.redeemPromoCode = functions.https.onRequest((req, res) => {
  return cors(req, res, async () => {
    if (!allowMethod(req, res, 'POST')) return;
    try {
      const caller = await access.authorize(req, 'promo');
      await access.consume(caller);
      res.json(await promo.redeem(caller, req.body));
    } catch (error) {
      sendError(res, error, 'Redeem promo code');
    }
  });
});

// Landing page "Join the list": open to everyone, counted per visitor
exports.joinWaitlist = functions.https.onRequest((req, res) => {
  return cors(req, res, async () => {
    if (!allowMethod(req, res, 'POST')) return;
    try {
      const caller = await access.authorize(req, 'waitlist');
      await access.consume(caller);
      res.json(await waitlist.join(req.body));
    } catch (error) {
      sendError(res, error, 'Join waitlist');
    }
  });
});

// Admin: everyone on the waitlist, newest first
exports.listWaitlist = functions.https.onRequest((req, res) => {
  return cors(req, res, async () => {
    if (!allowMethod(req, res, 'POST')) return;
    try {
      await verifyAdminAccess(req);
      res.json(await waitlist.list());
    } catch (error) {
      sendError(res, error, 'List waitlist');
    }
  });
});

// Admin: create one shared code, or one single-use code per email
exports.createPromoCodes = functions.https.onRequest((req, res) => {
  return cors(req, res, async () => {
    if (!allowMethod(req, res, 'POST')) return;
    try {
      const adminUser = await verifyAdminAccess(req);
      res.json(await promo.createCodes(adminUser, req.body));
    } catch (error) {
      sendError(res, error, 'Create promo codes');
    }
  });
});

// Admin: every code with its uses and who redeemed it
exports.listPromoCodes = functions.https.onRequest((req, res) => {
  return cors(req, res, async () => {
    if (!allowMethod(req, res, 'POST')) return;
    try {
      await verifyAdminAccess(req);
      res.json(await promo.listCodes());
    } catch (error) {
      sendError(res, error, 'List promo codes');
    }
  });
});

// Admin: switch a code on or off, or change its cap or redeem-by date
exports.updatePromoCode = functions.https.onRequest((req, res) => {
  return cors(req, res, async () => {
    if (!allowMethod(req, res, 'POST')) return;
    try {
      await verifyAdminAccess(req);
      res.json(await promo.updateCode(req.body));
    } catch (error) {
      sendError(res, error, 'Update promo code');
    }
  });
});

exports.healthCheck = functions.https.onRequest((req, res) => {
  return cors(req, res, () => {
    res.json({ status: 'OK', message: 'Firebase Functions are running' });
  });
});

const FANAR_DEFAULT_MODEL = "Fanar-C-2-27B";

// Sends instructions to Fanar and returns only the reply text
const askFanar = async (prompt, { maxTokens }) => {
  const data = await timedFetch("https://api.fanar.qa/v1/chat/completions", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Authorization": `Bearer ${process.env.FANAR_API_KEY}`,
    },
    body: JSON.stringify({
      model: FANAR_DEFAULT_MODEL,
      messages: [{ role: "user", content: prompt }],
      temperature: 0.3,
      max_tokens: maxTokens,
    }),
  }, { timeoutMs: FANAR_TIMEOUT_MS, service: "The AI service" }, async (response) => {
    if (!response.ok) {
      throw upstreamError("The AI service", response.status, await readErrorBody(response));
    }
    return response.json().catch(() => ({}));
  });
  return data?.choices?.[0]?.message?.content ?? "";
};

// Asks the AI for one Step 1 task and checks its reply
const runConceptTaskOnce = async (task) => {
  const { prompt, maxTokens } = buildConceptTaskPrompt(task);
  const text = await askFanar(prompt, { maxTokens });
  try {
    return readConceptTaskResult(task, text);
  } catch (error) {
    // Log only the size: the reply can contain the researcher's content
    logger.warn('Fanar task reply could not be used', {
      task: task.task,
      length: typeof text === 'string' ? text.length : 0,
    });
    throw error;
  }
};

// A keyword group that fails is tried once more, but only if there is still
// time to finish before the function's 2-minute limit
const KEYWORD_RETRY_WINDOW_MS = 45000;
const KEYWORD_RETRY_DELAY_MS = 1500;

const runKeywordGroup = async (group, startedAt, countRetry) => {
  try {
    return await runConceptTaskOnce(group);
  } catch (error) {
    if (Date.now() - startedAt > KEYWORD_RETRY_WINDOW_MS) throw error;
    logger.warn('Keyword group failed, trying once more', { concepts: group.input.concepts.length });
    await countRetry();
    await new Promise((resolve) => setTimeout(resolve, KEYWORD_RETRY_DELAY_MS));
    return runConceptTaskOnce(group);
  }
};

exports.callFanarApi = functions.https.onRequest(
  // Keyword replies can be long, so allow up to 2 minutes
  { ...AI_FUNCTION_OPTIONS, secrets: ["FANAR_API_KEY"], timeoutSeconds: 120 },
  (req, res) => {
    return cors(req, res, async () => {
      if (!allowMethod(req, res, 'POST')) return;
      try {
        const caller = await access.authorize(req, 'fanar');
        // Step 1 AI tasks: the server writes the AI instructions and checks the reply
        const task = validateConceptTaskRequest(req.body);
        if (task.task === 'generateKeywords') {
          // Up to 8 concepts per AI call (so at most 4 calls for 25 concepts), all sent
          // at the same time. If any group still fails after its retry, the whole
          // request fails, so the browser does not count it as a keyword generation.
          // Every AI call, and every retry, counts towards the caller's limit.
          const groups = splitKeywordTask(task);
          await access.consume(caller, groups.length);
          const startedAt = Date.now();
          const countRetry = () => access.consume(caller);
          const results = await Promise.all(groups.map((group) => runKeywordGroup(group, startedAt, countRetry)));
          return res.json({ data: mergeKeywordResults(task, results) });
        }
        await access.consume(caller);
        return res.json({ data: await runConceptTaskOnce(task) });
      } catch (error) {
        return sendError(res, error, "Fanar request");
      }
    });
  }
);
