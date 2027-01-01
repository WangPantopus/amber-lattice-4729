/**
 * What somebody looking for something (a listing with `is_wanted`) would pay at most, or null. The phones sent it as the
 * price before their form asked for a budget, so a post with only a price has that as its budget.
 */
const budgetOf = (row) => [row.budget_max, row.price].map(Number).find((amount) => amount > 0) || null;

/** A row as an app is given it: with that as its budget. An ordinary listing stays as it is. */
const withBudget = (row) => (row.is_wanted ? { ...row, budget_max: budgetOf(row) } : row);

/** In words, as the website writes it: "Budget: $1,200", in whole dollars, or "WANTED". */
function wantedText(row) {
  const dollars = Math.round(budgetOf(row) || 0);
  return dollars > 0 ? `Budget: $${dollars.toLocaleString('en-US')}` : 'WANTED';
}

module.exports = { budgetOf, withBudget, wantedText };
