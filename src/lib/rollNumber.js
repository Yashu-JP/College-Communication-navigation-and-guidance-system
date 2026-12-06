/**
 * Parses DBIT first-year roll numbers such as 26K038 or 26A05.
 * Format: <2-digit batch year><1-3 letter section><2-4 digit roll sequence>
 */
function parseRollNumber(raw) {
  const normalized = String(raw || '').trim().toUpperCase();
  if (!normalized) {
    return { valid: false, error: 'Enter your college roll number (e.g. 26K038).' };
  }

  const match = normalized.match(/^(\d{2})([A-Z]{1,3})(\d{2,4})$/);
  if (!match) {
    return {
      valid: false,
      error: 'Roll number must follow format like 26K038 or 26A05 (batch + section + number).',
    };
  }

  return {
    valid: true,
    rollNumber: normalized,
    batchYear: match[1],
    section: match[2],
    rollSeq: match[3],
  };
}

module.exports = {
  parseRollNumber,
};
