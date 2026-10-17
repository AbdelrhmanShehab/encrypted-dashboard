// Staff emails and UIDs that should never be used as customer grouping anchors
const KNOWN_STAFF_EMAILS = new Set([
    "alaahhesham01@gmail.com",
    "abdlrhmaan.17@gmail.com",
    "abdelrhmaan.17@gmail.com",
    "alaa@gmail.com",
    "aboda@gmail.com",
    "rafa@gmail.com",
]);

const KNOWN_STAFF_UIDS = new Set([
    "1F68LdzHkvNuroUr2uQ88i5HXSy2",
    "4sTos5UwI4VZEN5jY140vL4MO9B3",
    "C79seoW6pvRvFAjfIlNHJkwJhFp2",
    "CeopRzryydY9WxoC6cYYSNLpxlp1",
    "ftLBNv4o2FaITwuMJYg8zw8d6cE2",
    "6kANpgtOC9ZLQEZRaxH1uyBWvst1",
]);

export function normalizePhone(raw) {
    if (!raw) return "";
    let digits = String(raw).replace(/\D/g, "");
    if (digits.startsWith("20") && digits.length >= 12) {
        digits = digits.slice(2);
    }
    if (digits.length === 10 && digits.startsWith("1")) {
        digits = "0" + digits;
    }
    return digits.length >= 8 ? digits : "";
}

export function normalizeEmail(raw) {
    if (!raw) return "";
    let cleaned = String(raw).toLowerCase().trim().replace(/\.+$/, "");
    if (
        cleaned === "guest@unknown.com" ||
        cleaned === "guest@unkown.com" ||
        cleaned.endsWith("@manual-client.com") ||
        KNOWN_STAFF_EMAILS.has(cleaned)
    ) {
        return "";
    }
    if (cleaned.includes("@") && cleaned.includes(".")) {
        return cleaned;
    }
    return "";
}


export function customerKeyForOrder(order) {
  const phone = normalizePhone(order.delivery?.phone || order.contact?.phone || order.customer?.phone);
  const email = normalizeEmail(order.customer?.email) || normalizeEmail(order.contact?.email) || normalizeEmail(order.delivery?.email);
  if (phone) return 'phone:' + phone;
  if (email) return 'email:' + email;
  if (order.userId && !KNOWN_STAFF_UIDS.has(order.userId)) return 'user:' + order.userId;
  return 'order:' + order.id;
}
