// Typical prices for a set-price task before a place has finished tasks of its own (services/gig/gigPricingService.js
// uses those as soon as there are three). Whole dollars the poster pays for one helper, by kind of job and rough length.
//
// These are Pantopus's own estimates, rounded from published U.S. rates read on December 23, 2026: Wag!, Rover and Petful
// (dog walks), UrbanSitter (babysitting), Bark, HomeAdvisor and Taskrabbit (cleaning), Taskrabbit and Jobber (handyman),
// HireAHelper and Taskrabbit (moving), LawnStarter and Housecall Pro (yard work), Care.com and TutorCruncher (tutoring),
// Angi and HomeGuide (computer help), ZipRecruiter and Eventective (event help), Taskrabbit and Care.com (errands).
// The founder adjusted and approved them the same day: more for short jobs, tutoring and errands, and nothing under $15.
// They are for the work alone, never for materials, purchases or mileage. A kind of job with no published rate behind it
// has no row, and the app then shows no range: Cooking, Photography, Other. Licensed work gets quotes.
const HOURS = [0.5, 1, 2, 4];
const RANGES = {
  'Pet Care': [[16, 30], [25, 45], [45, 80], [80, 140]],
  'Child Care': [[18, 28], [20, 32], [40, 64], [80, 128]],
  Cleaning: [[25, 40], [35, 55], [65, 100], [120, 200]],
  Handyman: [[40, 65], [50, 90], [95, 170], [190, 340]],
  Moving: [[30, 45], [40, 70], [75, 130], [150, 260]],
  Gardening: [[25, 45], [40, 70], [70, 120], [130, 220]],
  Tutoring: [[20, 35], [30, 60], [55, 110], [110, 210]],
  'Tech Support': [[30, 55], [45, 90], [90, 170], [170, 320]],
  'Event Help': [[15, 25], [25, 45], [50, 85], [95, 170]],
  Delivery: [[15, 25], [22, 40], [40, 75], [80, 145]],
};
RANGES.Errands = RANGES.Delivery;
RANGES['Grocery Pickup'] = RANGES.Delivery;

/** The length on the list nearest to this many hours (30 minutes, 1, 2 or 4 hours), or null when it is off the list. */
function lengthFor(hours) {
  if (!Number.isFinite(hours) || hours <= 0 || hours > 6) return null;
  return HOURS.reduce((best, h) => (Math.abs(h - hours) < Math.abs(best - hours) ? h : best));
}

/** { low, high } for this kind of job and length, or null when we have no estimate for it. */
function startingPrice(category, hours) {
  const length = lengthFor(hours);
  const row = length && Object.prototype.hasOwnProperty.call(RANGES, category) ? RANGES[category] : null;
  if (!row) return null;
  const [low, high] = row[HOURS.indexOf(length)];
  return { low, high };
}

module.exports = { HOURS, RANGES, lengthFor, startingPrice };
