/**
 * جوال سعودي ← صيغة E.164 (+9665XXXXXXXX).
 * بيقبل: 05xxxxxxxx، 5xxxxxxxx، 9665…، +9665…، 009665…، بمسافات أو شرط، وبالأرقام العربية الهندية.
 * أي حاجة تانية (أرضي، رقم مش سعودي) = null.
 */
export function normalizeSaudiMobile(input: string): string | null {
  const digits = input
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/[\s\-().]/g, "")
    .replace(/^\+/, "00");
  if (!/^\d+$/.test(digits)) return null;
  const local = digits
    .replace(/^00966/, "")
    .replace(/^966/, "")
    .replace(/^0/, "");
  return /^5\d{8}$/.test(local) ? `+966${local}` : null;
}

/** للعرض: +966501234567 ← 050 123 4567 */
export function formatSaudiMobile(e164: string): string {
  const local = `0${e164.replace(/^\+966/, "")}`;
  return `${local.slice(0, 3)} ${local.slice(3, 6)} ${local.slice(6)}`;
}

/** رابط واتساب (wa.me) برسالة جاهزة؛ الرقم من غير "+". */
export function whatsappLink(e164: string, text: string): string {
  return `https://wa.me/${e164.replace(/^\+/, "")}?text=${encodeURIComponent(text)}`;
}
