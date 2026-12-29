'use strict';

// Ordinary requests and Ask share this check. It needs no viewer, location,
// provider lookup or model. Never pass the person's words to a directory URL.
const DIRECTORY_MESSAGE = 'Contact the practice directly by phone or through its official website for hours and appointments. Pantopus can’t send this request.';
const PRACTICE = [
  /\b(?:dentists?|dentistry|dental|orthodontists?|orthodontics?|endodontists?|periodontists?|oral surgeons?|root canals?|tooth ?aches?|teeth (?:cleaning|cleaned|whitening|whitened)|clean (?:my |our |the )?teeth|(?:limpieza|lavado) de (?:los )?dientes|limpiar(?:me)? los dientes|dentistas?|odontolog[oa]s?|limpieza dental)\b/,
  /\b(?:optometr(?:y|ists?)|ophthalmolog(?:y|ists?)|(?:eye|vision|eyesight) (?:care|doctors?|exams?|examinations?|tests?|checks?|appointments?|clinics?)|(?:check|test|examine) (?:my |our |the )?(?:vision|eyes|eyesight)|contact lens (?:fittings?|exams?|prescriptions?)|(?:examen|revision|prueba) (?:de |del )?(?:la |los )?(?:vista|vision|ojos|ocular)|oculistas?|optometristas?|oftalmolog[ao]s?)\b/,
  /\b(?:medical|physicians?|pediatricians?|paediatricians?|dermatolog(?:y|ists?)|cardiolog(?:y|ists?)|psychiatr(?:y|ists?)|psychologists?|ob gyn|obgyn|primary care|urgent care|health care|healthcare|mental health|health clinics?|physiotherap(?:y|ists?)|physical therap(?:y|ists?)|prescriptions?|vaccinations?|blood tests?|(?:check|look at|examine|remove) (?:a |the |my |this )?moles?|mole (?:check|exam|removal)|skin cancer)\b/,
  /\b(?:doctors?|clinics?|hospitals?|medic[oa]s?|clinicas?|pediatras?|farmacias?|prescription refills?|pharmacies|pharmacy)\b/,
  /牙医|牙醫|牙科|洗牙|牙痛|眼科|眼睛检查|眼睛檢查|检查眼睛|檢查眼睛|眼部检查|眼部檢查|验光|驗光|视力检查|視力檢查|诊所|診所|医院|醫院|看病|医生|醫生/,
];

function clinicalDirectoryOnly(...texts) {
  // A title can end with "eye" while the description starts with "exam".
  // Callers pass only the authored text fields, never identifiers or locations.
  const words = texts.filter((value) => typeof value === 'string').join(' ')
    .normalize('NFKD').toLowerCase().replace(/[\p{M}\p{Cf}]/gu, '').replace(/[^\p{L}\p{N}]+/gu, ' ');
  // Common product and sports names are not practice requests.
  const request = words.replace(/\b(?:rug doctor|(?:soccer|basketball|tennis|baseball|sports) clinics?)\b/g, ' ');
  return PRACTICE.some((pattern) => pattern.test(request));
}

module.exports = { clinicalDirectoryOnly, DIRECTORY_MESSAGE };
