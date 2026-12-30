'use strict';

// Ordinary requests and Ask share this check. It needs no viewer, location,
// provider lookup or model. Never pass the person's words to a directory URL.
const DIRECTORY_MESSAGE = 'Contact the practice directly by phone or through its official website for hours and appointments. Pantopus can’t send this request.';
const PRACTICE = [
  /\b(?:dentists?|dentistry|dental|orthodontists?|orthodontics?|endodontists?|periodontists?|oral surgeons?|root canals?|tooth ?aches?|(?:teeth|tooth) (?:extractions?|pulled|removed)|(?:extract|pull|remove) (?:(?:an?|my|the) )?(?:wisdom )?(?:tooth|teeth)|teeth (?:cleanings?|cleaned|whitening|whitened)|clean (?:my |our |the )?teeth|(?:limpieza|lavado) de (?:los )?dientes|limpiar(?:me)? los dientes|dentistas?|odontolog[oa]s?|limpieza dental)\b/,
  /\b(?:optometr(?:y|ists?)|ophthalmolog(?:y|ists?)|(?:eye|vision|eyesight) (?:care|doctors?|exams?|examinations?|tests?|checks?|appointments?|clinics?)|(?:check|test|examine) (?:my |our |the )?(?:vision|eyes|eyesight)|(?:eyes|vision|eyesight) (?:checked|tested|examined)|contact lens (?:fittings?|exams?|prescriptions?)|(?:examen|revision|prueba) (?:de |del )?(?:la |los )?(?:vista|vision|ojos|ocular)|oculistas?|optometristas?|oftalmolog[ao]s?)\b/,
  /\b(?:medical|physicians?|pediatricians?|paediatricians?|dermatolog(?:y|ists?)|cardiolog(?:y|ists?)|psychiatr(?:y|ists?)|psychologists?|ob gyn|obgyn|primary care|urgent care|health care|healthcare|mental health|health clinics?|physiotherap(?:y|ists?)|physical therap(?:y|ists?)|prescriptions?|vaccinations?|immunizations?|(?:flu|covid(?: 19)?|tetanus) (?:shots?|vaccines?|boosters?)|mammograms?|mammography|blood tests?|physical exams?|psychotherap(?:y|ists?)|(?:find|see|book|need|meet|talk to) (?:an? |my )?therapists?|(?:therapy|therapists?|counselling|counseling) for (?:depression|anxiety|ptsd)|(?:depression|anxiety|ptsd) (?:treatment|therapy|counseling)|(?:check|look at|examine|remove) (?:a |the |my |this )?moles?|mole (?:check|exam|removal)|skin cancer)\b/,
  /\b(?:doctors?|clinics?|hospitals?|medic[oa]s?|clinicas?|pediatras?|farmacias?|prescription refills?|pharmacies|pharmacy)\b/,
  /牙医|牙醫|牙科|洗牙|牙痛|眼科|眼睛检查|眼睛檢查|检查眼睛|檢查眼睛|眼部检查|眼部檢查|验光|驗光|视力检查|視力檢查|诊所|診所|医院|醫院|看病|医生|醫生/,
];

function clinicalDirectoryMessage(...texts) {
  // A title can end with "eye" while the description starts with "exam".
  // Callers pass only the authored text fields, never identifiers or locations.
  const words = texts.filter((value) => typeof value === 'string').join(' ')
    .normalize('NFKD').toLowerCase().replace(/[\p{M}\p{Cf}]/gu, '').replace(/[^\p{L}\p{N}]+/gu, ' ');
  // Common product and sports names are not practice requests.
  const request = words.replace(/\b(?:rug doctor|(?:soccer|basketball|tennis|baseball|sports) clinics?)\b/g, ' ');
  // Preserve Ask's emergency guidance locally, before a routine directory reply.
  if (/\b(?:suicidal|kill myself|hurt myself|end my life)\b/.test(request)) {
    return 'If you’re in immediate danger, call 911. For crisis support in the US, call or text 988.';
  }
  if (/\b(?:medical emergency|emergency medical|need an ambulance|in immediate danger)\b/.test(request)) {
    return 'If this is an emergency, call 911 now.';
  }
  return PRACTICE.some((pattern) => pattern.test(request)) ? DIRECTORY_MESSAGE : null;
}

function clinicalDirectoryOnly(...texts) {
  return clinicalDirectoryMessage(...texts) !== null;
}

// A phrase may cross two fields, but an exception in one must not hide another.
function directoryOnlyTaskSearch({ name, search, category }) {
  return clinicalDirectoryOnly(name, search, category) || [name, search, category].some(field => clinicalDirectoryOnly(field));
}

module.exports = { directoryOnlyTaskSearch, clinicalDirectoryOnly, clinicalDirectoryMessage, DIRECTORY_MESSAGE };
