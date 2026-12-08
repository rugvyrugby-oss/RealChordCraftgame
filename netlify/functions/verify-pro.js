// Checks with Stripe whether someone has an active ChordCraft Pro subscription.
//
// The browser sends ONE of:
//   { session_id: "cs_..." }  right after checkout (Stripe adds it to the
//                             redirect URL set on the Payment Link)
//   { code: "sub_..." }       on later visits / other devices (their Pro code)
//
// Replies { pro: true, code: "sub_..." } if the subscription is active,
// otherwise { pro: false }.
//
// Needs the STRIPE_SECRET_KEY environment variable in Netlify
// (Site configuration → Environment variables). Never put the key in code.

const STRIPE_API = "https://api.stripe.com/v1";

// past_due = a renewal payment failed and Stripe is still retrying it,
// so we give them a grace period instead of locking them out instantly.
const ACTIVE_STATUSES = new Set(["active", "trialing", "past_due"]);

const json = (statusCode, obj) => ({
  statusCode,
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(obj),
});

const stripeGet = async (path) => {
  const res = await fetch(STRIPE_API + path, {
    headers: { Authorization: "Bearer " + process.env.STRIPE_SECRET_KEY },
  });
  const data = await res.json();
  if (!res.ok) {
    const err = new Error((data.error && data.error.message) || "Stripe error");
    err.status = res.status;
    throw err;
  }
  return data;
};

exports.handler = async (event) => {
  if (event.httpMethod !== "POST") return json(405, { error: "POST only" });
  if (!process.env.STRIPE_SECRET_KEY) {
    return json(500, { error: "STRIPE_SECRET_KEY is not set in Netlify" });
  }

  let body;
  try {
    body = JSON.parse(event.body || "{}");
  } catch {
    return json(400, { error: "Bad request" });
  }

  const sessionId = typeof body.session_id === "string" ? body.session_id : "";
  const code = typeof body.code === "string" ? body.code.trim() : "";

  try {
    let subscriptionId;

    if (/^cs_(test|live)_[A-Za-z0-9]+$/.test(sessionId)) {
      const session = await stripeGet(
        "/checkout/sessions/" + encodeURIComponent(sessionId)
      );
      if (session.status !== "complete" || !session.subscription) {
        return json(200, { pro: false });
      }
      subscriptionId =
        typeof session.subscription === "string"
          ? session.subscription
          : session.subscription.id;
    } else if (/^sub_[A-Za-z0-9]+$/.test(code)) {
      subscriptionId = code;
    } else {
      return json(400, { error: "Bad request" });
    }

    const sub = await stripeGet(
      "/subscriptions/" + encodeURIComponent(subscriptionId)
    );
    if (!ACTIVE_STATUSES.has(sub.status)) return json(200, { pro: false });
    return json(200, { pro: true, code: subscriptionId });
  } catch (err) {
    // Unknown session or code: a definite "no", not a server error
    if (err.status === 404) return json(200, { pro: false });
    console.error("verify-pro:", err.message);
    return json(500, { error: "Could not reach Stripe" });
  }
};
