/**
 * Parses DBIT first-year roll numbers such as 26K038, 26A05, or 26N70.
 * Mandatory rules: batch year 26, section letter A through N, roll sequence 01..70 (or 001..070).
 */
function parseRollNumber(raw) {
  const normalized = String(raw || '')
    .trim()
    .toUpperCase()
    .replace(/[\s-]+/g, '');

  if (!normalized) {
    return { valid: false, error: 'Enter your college roll number (e.g. 26K038 or 26A05).' };
  }

  const match = normalized.match(/^26([A-N])(\d{1,3})$/);
  if (!match) {
    return {
      valid: false,
      error: 'Roll number must start with 26, followed by section A-N and roll number 01-70 (e.g. 26K038).',
    };
  }

  const seqNum = Number.parseInt(match[2], 10);
  if (!Number.isInteger(seqNum) || seqNum < 1 || seqNum > 70) {
    return {
      valid: false,
      error: 'Roll number sequence must be between 01 and 70 (e.g. 26K001 to 26K070).',
    };
  }

  return {
    valid: true,
    rollNumber: normalized,
    batchYear: '26',
    section: match[1],
    rollSeq: match[2],
  };
}

module.exports = {
  parseRollNumber,
};
