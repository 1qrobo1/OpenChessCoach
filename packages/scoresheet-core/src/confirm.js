// Confirmation engine. Given a sheet, decodeSheet finds the first cell it cannot
// settle. planQuestions asks only about cells that matter: the first unsettled
// cell, plus confirmations a person has applied as hard constraints. Each
// confirmation fixes one reading and the sheet is decoded again.
const { decodeSheet } = require('./decode');
const { createSheet } = require('./model');

// Returns the next cell to ask about, or null when the sheet is complete.
// A cell is "asked" when it is ambiguous or illegal, so the user settles it.
function nextQuestion(input) {
  const decoded = decodeSheet(input);
  if (decoded.status === 'complete') return null;
  const stop = decoded.plies[decoded.plies.length - 1];
  return { index: stop.index, status: decoded.status, options: stop.legal };
}

// Applies a user's choice for one cell as a hard constraint. The chosen reading
// becomes the only candidate for that cell and is marked confirmed.
function confirmCell(input, index, san) {
  const sheet = createSheet(input);
  const cell = sheet.cells[index];
  if (!cell) throw new RangeError(`no cell at index ${index}`);
  const cells = sheet.cells.map((c) => (c.index === index
    ? { index, readings: [{ san }], selected: san, confirmed: true, asWritten: c.asWritten || c.readings[0].san }
    : c));
  return createSheet({ startFen: sheet.startFen, cells });
}

// Confirms a whole decoded line in order, asking only where the rules leave a
// choice. The `choose` callback stands in for the person: it receives a question
// and returns the SAN they confirm. Returns { sheet, questions }.
function confirmAll(input, choose) {
  let sheet = createSheet(input);
  const questions = [];
  for (let guard = 0; guard <= sheet.cells.length; guard += 1) {
    const question = nextQuestion(sheet);
    if (!question) return { sheet, questions };
    if (question.status === 'illegal' || question.options.length === 0) {
      throw new RangeError(`cell ${question.index} has no legal reading`);
    }
    const san = choose(question);
    if (!question.options.includes(san)) throw new RangeError(`"${san}" is not a legal option for cell ${question.index}`);
    questions.push({ index: question.index, options: question.options, chosen: san });
    sheet = confirmCell(sheet, question.index, san);
  }
  throw new Error('confirmation did not converge');
}

module.exports = { nextQuestion, confirmCell, confirmAll };
