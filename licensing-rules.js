/* Kallus State & Regional Licensing & Reciprocity Engine (v146).
 * Global-ready ISO country-region schema (e.g. 'US-MT', future 'CA-AB', 'NZ', 'AU-NSW').
 * Reference only — never legal advice or a license. Always confirm directly with the official board.
 */
(function (root) {
  'use strict';

  const DATASET_VERSION = '2026.12.25';
  const VERIFIED_DATE = '2026-12-25';
  const LEAD_TIME_DAYS = 42; // 6 weeks

  const localRule = (tradeLabel, note) => ({
    scope: 'local',
    boardName: 'City / County Building Departments',
    boardUrl: null,
    verificationUrl: null,
    status: 'local_jurisdiction',
    reciprocity: { journeyman: [], master: [] },
    examEarnedRequired: false,
    leadTimeWeeks: null,
    notes: note || ('No statewide ' + tradeLabel + ' license. Licensing is handled at the city or county building department level where you work.'),
    verifiedDate: VERIFIED_DATE,
  });

  const stateRule = ({
    boardName,
    boardUrl,
    verificationUrl,
    status = 'endorsement_review',
    journeyman = [],
    master = [],
    examEarnedRequired = true,
    leadTimeWeeks = '4–6 weeks',
    notes,
  }) => ({
    scope: 'statewide',
    boardName,
    boardUrl,
    verificationUrl: verificationUrl || boardUrl,
    status,
    reciprocity: { journeyman, master },
    examEarnedRequired,
    leadTimeWeeks,
    notes,
    verifiedDate: VERIFIED_DATE,
  });

  // All 50 US states + District of Columbia (51 jurisdictions) keyed by ISO 'US-XX'.
  const JURISDICTIONS = {
    'US-AL': {
      code: 'AL', key: 'US-AL', name: 'Alabama', country: 'US',
      electrical: stateRule({
        boardName: 'Alabama Electrical Contractors Board',
        boardUrl: 'https://www.aecb.alabama.gov/',
        verificationUrl: 'https://www.aecb.alabama.gov/',
        status: 'endorsement_review',
        notes: 'Alabama licenses journeyman electricians and electrical contractors statewide. Check AECB for current reciprocal agreements and verification forms.',
      }),
      plumbing: stateRule({
        boardName: 'Alabama Plumbers & Gas Fitters Examining Board',
        boardUrl: 'https://pgfb.alabama.gov/',
        verificationUrl: 'https://pgfb.alabama.gov/',
        status: 'endorsement_review',
        notes: 'Alabama licenses journeyman and master plumbers statewide. Confirm current out-of-state exam or endorsement rules with PGFB.',
      }),
    },
    'US-AK': {
      code: 'AK', key: 'US-AK', name: 'Alaska', country: 'US',
      electrical: stateRule({
        boardName: 'Alaska Dept. of Labor — Mechanical Inspection (Electrical)',
        boardUrl: 'https://labor.alaska.gov/lss/mihome.htm',
        verificationUrl: 'https://labor.alaska.gov/lss/mihome.htm',
        status: 'endorsement_review',
        notes: 'Alaska issues statewide Electrical Administrator and Journeyman Certificates of Fitness. Confirm current reciprocal states directly with Mechanical Inspection.',
      }),
      plumbing: stateRule({
        boardName: 'Alaska Dept. of Labor — Mechanical Inspection (Plumbing)',
        boardUrl: 'https://labor.alaska.gov/lss/mihome.htm',
        verificationUrl: 'https://labor.alaska.gov/lss/mihome.htm',
        status: 'endorsement_review',
        notes: 'Alaska issues statewide Plumber Journeyman Certificates of Fitness. Out-of-state hours and exam requirements are reviewed by Mechanical Inspection.',
      }),
    },
    'US-AZ': {
      code: 'AZ', key: 'US-AZ', name: 'Arizona', country: 'US',
      electrical: stateRule({
        boardName: 'Arizona Registrar of Contractors (ROC)',
        boardUrl: 'https://roc.az.gov/',
        verificationUrl: 'https://roc.az.gov/contractor-search',
        status: 'endorsement_review',
        notes: 'Arizona licenses electrical contractors statewide through ROC (no statewide journeyman card; check local city/county rules if working as an individual).',
      }),
      plumbing: stateRule({
        boardName: 'Arizona Registrar of Contractors (ROC)',
        boardUrl: 'https://roc.az.gov/',
        verificationUrl: 'https://roc.az.gov/contractor-search',
        status: 'endorsement_review',
        notes: 'Arizona licenses plumbing contractors statewide through ROC (no statewide journeyman card; confirm local city/county requirements where you work).',
      }),
    },
    'US-AR': {
      code: 'AR', key: 'US-AR', name: 'Arkansas', country: 'US',
      electrical: stateRule({
        boardName: 'Arkansas Board of Electrical Examiners',
        boardUrl: 'https://www.labor.arkansas.gov/licensing/board-of-electrical-examiners/',
        verificationUrl: 'https://www.labor.arkansas.gov/licensing/board-of-electrical-examiners/',
        status: 'endorsement_review',
        notes: 'Arkansas participates in multi-state electrical reciprocity for exam-earned licenses held 1+ year. Verify your state and level on the Board portal.',
      }),
      plumbing: stateRule({
        boardName: 'Arkansas Dept. of Health — Plumbing & Natural Gas',
        boardUrl: 'https://www.healthy.arkansas.gov/programs-services/topics/plumbing-and-natural-gas',
        verificationUrl: 'https://www.healthy.arkansas.gov/programs-services/topics/plumbing-and-natural-gas',
        status: 'endorsement_review',
        notes: 'Arkansas licenses journeyman and master plumbers through the Dept. of Health. Confirm out-of-state endorsement or exam rules directly with ADH.',
      }),
    },
    'US-CA': {
      code: 'CA', key: 'US-CA', name: 'California', country: 'US',
      electrical: stateRule({
        boardName: 'California DIR — Electrician Certification Unit (DLSE)',
        boardUrl: 'https://www.dir.ca.gov/dlse/ecu/electricaltrade.html',
        verificationUrl: 'https://www.dir.ca.gov/dlse/ecu/electricaltrade.html',
        status: 'no_reciprocity',
        notes: 'California does not reciprocate out-of-state journeyman electrician licenses. Applicants must document qualifying hours and pass the California DIR certification exam.',
      }),
      plumbing: stateRule({
        boardName: 'Contractors State License Board (CSLB)',
        boardUrl: 'https://www.cslb.ca.gov/',
        verificationUrl: 'https://www.cslb.ca.gov/OnlineServices/CheckLicenseII/CheckLicense.aspx',
        status: 'endorsement_review',
        notes: 'California licenses C-36 plumbing contractors statewide via CSLB (no statewide journeyman plumber card). Limited contractor reciprocity applies to select states.',
      }),
    },
    'US-CO': {
      code: 'CO', key: 'US-CO', name: 'Colorado', country: 'US',
      electrical: stateRule({
        boardName: 'Colorado State Electrical Board (DORA / DPO)',
        boardUrl: 'https://dpo.colorado.gov/Electrical/Applications',
        verificationUrl: 'https://apps2.colorado.gov/dora/licensing/Lookup/LicenseLookup.aspx',
        status: 'verified_reciprocity',
        journeyman: ['AK', 'AR', 'ID', 'IA', 'MN', 'MT', 'NE', 'NH', 'NM', 'ND', 'OK', 'SD', 'UT', 'WY'],
        master: [],
        notes: 'Journeyman reciprocity covers 14 NERA states with an active exam-earned license held 1+ year. Master licenses cannot be granted by reciprocity (Board Rule 1.7(F)).',
      }),
      plumbing: stateRule({
        boardName: 'Colorado State Plumbing Board (DORA / DPO)',
        boardUrl: 'https://dpo.colorado.gov/Plumbing/Applications',
        verificationUrl: 'https://apps2.colorado.gov/dora/licensing/Lookup/LicenseLookup.aspx',
        status: 'endorsement_review',
        notes: 'Colorado reviews out-of-state plumber applications by endorsement based on substantial equivalence and verified experience. Confirm directly with DPO.',
      }),
    },
    'US-CT': {
      code: 'CT', key: 'US-CT', name: 'Connecticut', country: 'US',
      electrical: stateRule({
        boardName: 'Connecticut Dept. of Consumer Protection — Electrical',
        boardUrl: 'https://portal.ct.gov/dcp/knowledge-base/articles/faqs/explore-licenses-offered-by-dcp',
        verificationUrl: 'https://www.elicense.ct.gov/',
        status: 'endorsement_review',
        notes: 'Connecticut licenses E-1 (Unlimited Contractor) and E-2 (Unlimited Journeyperson) electricians statewide. Out-of-state applicants are reviewed by DCP.',
      }),
      plumbing: stateRule({
        boardName: 'Connecticut Dept. of Consumer Protection — Plumbing',
        boardUrl: 'https://portal.ct.gov/DCP/License-Services-Division/All-License-Applications/Plumbing-and-Pipefitting-Licensing',
        verificationUrl: 'https://www.elicense.ct.gov/',
        status: 'endorsement_review',
        notes: 'Connecticut licenses P-1 and P-2 plumbers statewide through DCP. Confirm out-of-state exam or equivalence requirements on the DCP portal.',
      }),
    },
    'US-DE': {
      code: 'DE', key: 'US-DE', name: 'Delaware', country: 'US',
      electrical: stateRule({
        boardName: 'Delaware Board of Electrical Examiners',
        boardUrl: 'https://dpr.delaware.gov/boards/electrician/',
        verificationUrl: 'https://delpros.delaware.gov/OH_VerifyLicense',
        status: 'endorsement_review',
        notes: 'Delaware licenses journeyperson and master electricians statewide and reviews out-of-state reciprocity based on substantially similar standards.',
      }),
      plumbing: stateRule({
        boardName: 'Delaware Board of Plumbing, Heating, Ventilation, Air Conditioning & Refrigeration',
        boardUrl: 'https://dpr.delaware.gov/boards/plumbing/',
        verificationUrl: 'https://delpros.delaware.gov/OH_VerifyLicense',
        status: 'endorsement_review',
        notes: 'Delaware licenses master plumbers statewide through DPR and evaluates out-of-state reciprocity case by case.',
      }),
    },
    'US-DC': {
      code: 'DC', key: 'US-DC', name: 'District of Columbia', country: 'US',
      electrical: stateRule({
        boardName: 'DC Dept. of Licensing and Consumer Protection (DLCP) — Electrical Board',
        boardUrl: 'https://dlcp.dc.gov/page/industrial-trades',
        verificationUrl: 'https://dlcp.dc.gov/page/industrial-trades',
        status: 'endorsement_review',
        notes: 'DC licenses apprentice, journeyman, and master electricians through DLCP. Out-of-state endorsement or reciprocity is reviewed by the Board.',
      }),
      plumbing: stateRule({
        boardName: 'DC Dept. of Licensing and Consumer Protection (DLCP) — Plumbing Board',
        boardUrl: 'https://dlcp.dc.gov/page/industrial-trades',
        verificationUrl: 'https://dlcp.dc.gov/page/industrial-trades',
        status: 'endorsement_review',
        notes: 'DC licenses journeyman and master plumbers through DLCP. Confirm current endorsement and exam requirements directly on dlcp.dc.gov.',
      }),
    },
    'US-FL': {
      code: 'FL', key: 'US-FL', name: 'Florida', country: 'US',
      electrical: stateRule({
        boardName: 'Florida DBPR — Electrical Contractors’ Licensing Board',
        boardUrl: 'https://www2.myfloridalicense.com/electrical-contractors/',
        verificationUrl: 'https://www.myfloridalicense.com/wl11.asp',
        status: 'endorsement_review',
        notes: 'Florida licenses electrical contractors statewide via DBPR (journeyman cards are local/county). Check DBPR for contractor endorsement rules.',
      }),
      plumbing: stateRule({
        boardName: 'Florida DBPR — Construction Industry Licensing Board',
        boardUrl: 'https://www2.myfloridalicense.com/construction-industry/',
        verificationUrl: 'https://www.myfloridalicense.com/wl11.asp',
        status: 'endorsement_review',
        notes: 'Florida licenses plumbing contractors statewide via DBPR (journeyman cards are issued locally). Check DBPR for contractor endorsement.',
      }),
    },
    'US-GA': {
      code: 'GA', key: 'US-GA', name: 'Georgia', country: 'US',
      electrical: stateRule({
        boardName: 'Georgia State Construction Industry Licensing Board — Electrical',
        boardUrl: 'https://sos.ga.gov/state-construction-industry-licensing-board',
        verificationUrl: 'https://verify.sos.ga.gov/verification/',
        status: 'endorsement_review',
        notes: 'Georgia licenses electrical contractors statewide (no statewide journeyman electrician license). Check SOS for current contractor reciprocity.',
      }),
      plumbing: stateRule({
        boardName: 'Georgia State Construction Industry Licensing Board — Plumbing',
        boardUrl: 'https://sos.ga.gov/state-construction-industry-licensing-board',
        verificationUrl: 'https://verify.sos.ga.gov/verification/',
        status: 'endorsement_review',
        notes: 'Georgia licenses journeyman and master plumbers statewide through the Construction Industry Licensing Board. Confirm endorsement rules on sos.ga.gov.',
      }),
    },
    'US-HI': {
      code: 'HI', key: 'US-HI', name: 'Hawaii', country: 'US',
      electrical: stateRule({
        boardName: 'Hawaii DCCA — Board of Electricians and Plumbers',
        boardUrl: 'https://cca.hawaii.gov/pvl/boards/electrician/',
        verificationUrl: 'https://mypvl.dcca.hawaii.gov/public-license-search/',
        status: 'no_reciprocity',
        notes: 'Hawaii does not reciprocate out-of-state electrician licenses. Applicants must document qualifying hours and pass the Hawaii Board exam.',
      }),
      plumbing: stateRule({
        boardName: 'Hawaii DCCA — Board of Electricians and Plumbers',
        boardUrl: 'https://cca.hawaii.gov/pvl/boards/electrician/',
        verificationUrl: 'https://mypvl.dcca.hawaii.gov/public-license-search/',
        status: 'no_reciprocity',
        notes: 'Hawaii does not reciprocate out-of-state plumber licenses. Applicants must meet Hawaii experience hours and pass the state exam.',
      }),
    },
    'US-ID': {
      code: 'ID', key: 'US-ID', name: 'Idaho', country: 'US',
      electrical: stateRule({
        boardName: 'Idaho Division of Occupational and Professional Licenses (DOPL) — Electrical',
        boardUrl: 'https://dopl.idaho.gov/ele/',
        verificationUrl: 'https://dopl.idaho.gov/ele/',
        status: 'verified_reciprocity',
        journeyman: ['AK', 'AZ', 'AR', 'CO', 'IL', 'IA', 'ME', 'MN', 'MT', 'NH', 'NM', 'ND', 'OK', 'OR', 'SD', 'TX', 'WI', 'WY'],
        master: [],
        notes: 'Journeyman electrical reciprocity covers 18 states with an active exam-earned license. Master applicants with an exam-earned license are reviewed by DOPL (may require Idaho master exam).',
      }),
      plumbing: stateRule({
        boardName: 'Idaho Division of Occupational and Professional Licenses (DOPL) — Plumbing',
        boardUrl: 'https://dopl.idaho.gov/plb/',
        verificationUrl: 'https://dopl.idaho.gov/plb/',
        status: 'verified_reciprocity',
        journeyman: ['MT', 'OR'],
        master: [],
        notes: 'Journeyman plumbing reciprocity applies to exam-earned Montana and Oregon licenses. Contractor and master credentials are not reciprocal.',
      }),
    },
    'US-IL': {
      code: 'IL', key: 'US-IL', name: 'Illinois', country: 'US',
      electrical: localRule('electrical', 'Illinois has no statewide electrician license. Municipalities (such as Chicago and local cities/counties) issue their own electrical licenses and exams.'),
      plumbing: stateRule({
        boardName: 'Illinois Dept. of Public Health (IDPH) — Plumbing Program',
        boardUrl: 'https://dph.illinois.gov/topics-services/environmental-health-protection/plumbing.html',
        verificationUrl: 'https://dph.illinois.gov/topics-services/environmental-health-protection/plumbing.html',
        status: 'endorsement_review',
        notes: 'Illinois licenses plumbers statewide via IDPH (Chicago also has its own city license). Confirm out-of-state exam requirements directly with IDPH.',
      }),
    },
    'US-IN': {
      code: 'IN', key: 'US-IN', name: 'Indiana', country: 'US',
      electrical: localRule('electrical', 'Indiana has no statewide electrician license. Licensing is handled by individual cities and counties (e.g. Indianapolis, Fort Wayne).'),
      plumbing: stateRule({
        boardName: 'Indiana Plumbing Commission (PLA)',
        boardUrl: 'https://www.in.gov/pla/professions/plumbing-home/plumbing-board',
        verificationUrl: 'https://mylicense.in.gov/EVerification/Search.aspx',
        status: 'endorsement_review',
        notes: 'Indiana licenses journeyman plumbers and plumbing contractors statewide through PLA. Confirm out-of-state reciprocity or exam rules with the Commission.',
      }),
    },
    'US-IA': {
      code: 'IA', key: 'US-IA', name: 'Iowa', country: 'US',
      electrical: stateRule({
        boardName: 'Iowa Electrical Examining Board (DIAL)',
        boardUrl: 'https://dial.iowa.gov/topics/building-construction-trades',
        verificationUrl: 'https://dial.iowa.gov/topics/building-construction-trades',
        status: 'endorsement_review',
        notes: 'Iowa participates in multi-state electrical reciprocity (NERA) for exam-earned Class A licenses. Verify your state and level on dial.iowa.gov.',
      }),
      plumbing: stateRule({
        boardName: 'Iowa Plumbing & Mechanical Systems Board (DIAL)',
        boardUrl: 'https://dial.iowa.gov/boards-0/plumbing-mechanical',
        verificationUrl: 'https://dial.iowa.gov/boards-0/plumbing-mechanical',
        status: 'endorsement_review',
        notes: 'Iowa licenses journeyman and master plumbers statewide through DIAL. Confirm current reciprocity agreements on the PMSB portal.',
      }),
    },
    'US-KS': {
      code: 'KS', key: 'US-KS', name: 'Kansas', country: 'US',
      electrical: localRule('electrical', 'Kansas has no statewide electrician license. Cities and counties (such as Wichita, Johnson County, Topeka) issue local electrical licenses.'),
      plumbing: localRule('plumbing', 'Kansas has no statewide plumber license. Cities and counties issue local plumbing licenses and recognize standard ICC/Block exams locally.'),
    },
    'US-KY': {
      code: 'KY', key: 'US-KY', name: 'Kentucky', country: 'US',
      electrical: stateRule({
        boardName: 'Kentucky Dept. of Housing, Buildings and Construction — Electrical',
        boardUrl: 'https://dhbc.ky.gov/',
        verificationUrl: 'https://dhbc.ky.gov/',
        status: 'endorsement_review',
        notes: 'Kentucky licenses electricians, master electricians, and electrical contractors statewide via DHBC. Check DHBC for current reciprocal states.',
      }),
      plumbing: stateRule({
        boardName: 'Kentucky Dept. of Housing, Buildings and Construction — Plumbing',
        boardUrl: 'https://dhbc.ky.gov/',
        verificationUrl: 'https://dhbc.ky.gov/',
        status: 'endorsement_review',
        notes: 'Kentucky licenses journeyman and master plumbers statewide via DHBC. Out-of-state applicants should confirm exam or reciprocity rules with DHBC.',
      }),
    },
    'US-LA': {
      code: 'LA', key: 'US-LA', name: 'Louisiana', country: 'US',
      electrical: stateRule({
        boardName: 'Louisiana State Licensing Board for Contractors (LSLBC)',
        boardUrl: 'https://lslbc.louisiana.gov/',
        verificationUrl: 'https://lslbc.louisiana.gov/contractor-search/',
        status: 'endorsement_review',
        notes: 'Louisiana licenses electrical contractors statewide via LSLBC (individual journeyman cards are issued locally). LSLBC offers contractor trade-exam reciprocity with select states.',
      }),
      plumbing: stateRule({
        boardName: 'State Plumbing Board of Louisiana (SPBLA)',
        boardUrl: 'https://spbla.com/',
        verificationUrl: 'https://spbla.com/',
        status: 'endorsement_review',
        notes: 'Louisiana licenses journeyman and master plumbers statewide via SPBLA. Confirm out-of-state application and exam rules directly with SPBLA.',
      }),
    },
    'US-ME': {
      code: 'ME', key: 'US-ME', name: 'Maine', country: 'US',
      electrical: stateRule({
        boardName: 'Maine Electricians’ Examining Board (OPOR)',
        boardUrl: 'https://www.maine.gov/pfr/professionallicensing/professions/electricians',
        verificationUrl: 'https://www.pfr.maine.gov/almsonline/almsquery/welcome.aspx',
        status: 'endorsement_review',
        notes: 'Maine participates in electrical reciprocity with several states for exam-earned licenses. Confirm your state and level on maine.gov.',
      }),
      plumbing: stateRule({
        boardName: 'Maine Plumbers’ Examining Board (OPOR)',
        boardUrl: 'https://www.maine.gov/pfr/professionallicensing/professions/plumbers-examining-board',
        verificationUrl: 'https://www.pfr.maine.gov/almsonline/almsquery/welcome.aspx',
        status: 'endorsement_review',
        notes: 'Maine licenses journeyman and master plumbers statewide through OPOR. Confirm endorsement or exam requirements directly with the Board.',
      }),
    },
    'US-MD': {
      code: 'MD', key: 'US-MD', name: 'Maryland', country: 'US',
      electrical: stateRule({
        boardName: 'Maryland State Board of Electricians (Dept. of Labor)',
        boardUrl: 'https://www.labor.maryland.gov/license/elec/',
        verificationUrl: 'https://www.dllr.state.md.us/cgi-bin/ElectronicLicensing/OP_Search/OP_search.cgi',
        status: 'endorsement_review',
        notes: 'Maryland licenses apprentice, journeyperson, and master electricians statewide and evaluates reciprocity with neighboring/equivalent boards.',
      }),
      plumbing: stateRule({
        boardName: 'Maryland State Board of Plumbing (Dept. of Labor)',
        boardUrl: 'https://www.labor.maryland.gov/license/pl/',
        verificationUrl: 'https://www.dllr.state.md.us/cgi-bin/ElectronicLicensing/OP_Search/OP_search.cgi',
        status: 'endorsement_review',
        notes: 'Maryland licenses journeyman and master plumbers statewide (WSSC covers Montgomery/Prince George’s counties separately). Confirm reciprocity with MD Labor.',
      }),
    },
    'US-MA': {
      code: 'MA', key: 'US-MA', name: 'Massachusetts', country: 'US',
      electrical: stateRule({
        boardName: 'Massachusetts Board of State Examiners of Electricians',
        boardUrl: 'https://www.mass.gov/orgs/board-of-state-examiners-of-electricians',
        verificationUrl: 'https://elicensing21.mass.gov/CitizenAccess/',
        status: 'endorsement_review',
        notes: 'Massachusetts licenses journeyman and master electricians statewide and maintains limited reciprocity (e.g. New Hampshire). Verify current rules on mass.gov.',
      }),
      plumbing: stateRule({
        boardName: 'Massachusetts Board of State Examiners of Plumbers and Gas Fitters',
        boardUrl: 'https://www.mass.gov/orgs/board-of-state-examiners-of-plumbers-and-gas-fitters',
        verificationUrl: 'https://elicensing21.mass.gov/CitizenAccess/',
        status: 'endorsement_review',
        notes: 'Massachusetts licenses journeyman and master plumbers statewide. Out-of-state applicants must verify experience and code exam rules on mass.gov.',
      }),
    },
    'US-MI': {
      code: 'MI', key: 'US-MI', name: 'Michigan', country: 'US',
      electrical: stateRule({
        boardName: 'Michigan LARA — Bureau of Construction Codes (Electrical)',
        boardUrl: 'https://www.michigan.gov/lara/bureau-list/bcc/sections/licensing-section/pathway-to-licensure',
        verificationUrl: 'https://aca-prod.accela.com/MILARA/',
        status: 'no_reciprocity',
        notes: 'Michigan generally does not offer statewide electrical license reciprocity; out-of-state applicants document hours and apply to test with LARA.',
      }),
      plumbing: stateRule({
        boardName: 'Michigan LARA — Bureau of Construction Codes (Plumbing)',
        boardUrl: 'https://www.michigan.gov/lara/bureau-list/bcc/sections/licensing-section/pathway-to-licensure',
        verificationUrl: 'https://aca-prod.accela.com/MILARA/',
        status: 'no_reciprocity',
        notes: 'Michigan licenses journeyman and master plumbers statewide via LARA and does not generally offer reciprocity; verify exam eligibility on michigan.gov.',
      }),
    },
    'US-MN': {
      code: 'MN', key: 'US-MN', name: 'Minnesota', country: 'US',
      electrical: stateRule({
        boardName: 'Minnesota Dept. of Labor and Industry (DLI) — Electrical',
        boardUrl: 'https://www.dli.mn.gov/workers/electrician-or-electrical-installer/electrical-license-reciprocity',
        verificationUrl: 'https://secure.doli.state.mn.us/lookup/licensing.aspx',
        status: 'verified_reciprocity',
        journeyman: ['AK', 'AR', 'CO', 'IA', 'MT', 'NE', 'ND', 'SD', 'WY'],
        master: ['IA', 'ND', 'SD', 'NE'],
        notes: 'Class A journeyworker reciprocity covers 9 states (and Class A master covers IA, ND, SD, NE) for exam-earned licenses held 1+ year without a prior failed MN exam.',
      }),
      plumbing: stateRule({
        boardName: 'Minnesota Dept. of Labor and Industry (DLI) — Plumbing',
        boardUrl: 'https://www.dli.mn.gov/workers/plumber/plumbing-license-basics',
        verificationUrl: 'https://secure.doli.state.mn.us/lookup/licensing.aspx',
        status: 'endorsement_review',
        notes: 'Minnesota licenses journeyworker and master plumbers statewide via DLI. Confirm current reciprocal states (such as ND/SD where applicable) on dli.mn.gov.',
      }),
    },
    'US-MS': {
      code: 'MS', key: 'US-MS', name: 'Mississippi', country: 'US',
      electrical: stateRule({
        boardName: 'Mississippi State Board of Contractors (MSBOC)',
        boardUrl: 'https://www.msboc.us/',
        verificationUrl: 'https://www.msboc.us/',
        status: 'endorsement_review',
        notes: 'Mississippi licenses electrical contractors statewide via MSBOC (journeyman cards are local). MSBOC offers contractor trade-exam reciprocity with select states.',
      }),
      plumbing: stateRule({
        boardName: 'Mississippi State Board of Contractors (MSBOC)',
        boardUrl: 'https://www.msboc.us/',
        verificationUrl: 'https://www.msboc.us/',
        status: 'endorsement_review',
        notes: 'Mississippi licenses plumbing contractors statewide via MSBOC (individual plumber cards are local). Confirm contractor reciprocity on msboc.us.',
      }),
    },
    'US-MO': {
      code: 'MO', key: 'US-MO', name: 'Missouri', country: 'US',
      electrical: localRule('electrical', 'Missouri has no mandatory statewide journeyman electrician license (an optional statewide electrical contractor license exists via PR.MO.GOV, while individual cards are city/county).'),
      plumbing: localRule('plumbing', 'Missouri has no statewide plumber license. Cities and counties (such as St. Louis County and Kansas City) issue local plumbing licenses.'),
    },
    'US-MT': {
      code: 'MT', key: 'US-MT', name: 'Montana', country: 'US',
      electrical: stateRule({
        boardName: 'Montana State Electrical Board (DLI / BSD)',
        boardUrl: 'https://boards.bsd.dli.mt.gov/electrical/',
        verificationUrl: 'https://ebizws.mt.gov/PUBLICPORTAL/searchform?mylist=licenses',
        status: 'verified_reciprocity',
        journeyman: ['AL', 'AK', 'AR', 'CO', 'CT', 'HI', 'ID', 'IA', 'NH', 'ND', 'OK', 'OR', 'RI', 'SD', 'UT', 'VT', 'VA', 'WA', 'WI', 'WY'],
        master: ['AL', 'ID', 'NE', 'UT', 'WY'],
        notes: 'Montana grants electrical licensure by endorsement from states rated substantially equivalent (20 journeyman states, 5 master states). Requires verification of every license held.',
      }),
      plumbing: stateRule({
        boardName: 'Montana Board of Plumbers (DLI / BSD)',
        boardUrl: 'https://boards.bsd.dli.mt.gov/plumbers/',
        verificationUrl: 'https://ebizws.mt.gov/PUBLICPORTAL/searchform?mylist=licenses',
        status: 'verified_reciprocity',
        journeyman: ['ID', 'OR'],
        master: [],
        notes: 'Journeyman plumbing reciprocity applies to exam-earned Idaho and Oregon licenses. Montana plumbing endorsement rules were updated in 2026 — confirm current status on mt.gov.',
      }),
    },
    'US-NE': {
      code: 'NE', key: 'US-NE', name: 'Nebraska', country: 'US',
      electrical: stateRule({
        boardName: 'Nebraska State Electrical Division',
        boardUrl: 'https://electrical.nebraska.gov/',
        verificationUrl: 'https://electrical.nebraska.gov/',
        status: 'endorsement_review',
        notes: 'Nebraska licenses journeyman and electrical contractor licenses statewide and participates in multi-state NERA reciprocity. Confirm your state on electrical.nebraska.gov.',
      }),
      plumbing: localRule('plumbing', 'Nebraska has no statewide plumber license. Cities such as Omaha and Lincoln issue local plumbing licenses.'),
    },
    'US-NV': {
      code: 'NV', key: 'US-NV', name: 'Nevada', country: 'US',
      electrical: stateRule({
        boardName: 'Nevada State Contractors Board (NSCB)',
        boardUrl: 'https://www.nvcontractorsboard.com/',
        verificationUrl: 'https://app.nvcontractorsboard.com/Clients/NVSCB/Public/ContractorLicenseSearch/ContractorLicenseSearch.aspx',
        status: 'endorsement_review',
        notes: 'Nevada licenses C-2 electrical contractors statewide via NSCB (journeyman cards are local/county, e.g. Clark County). Limited contractor reciprocity exists.',
      }),
      plumbing: stateRule({
        boardName: 'Nevada State Contractors Board (NSCB)',
        boardUrl: 'https://www.nvcontractorsboard.com/',
        verificationUrl: 'https://app.nvcontractorsboard.com/Clients/NVSCB/Public/ContractorLicenseSearch/ContractorLicenseSearch.aspx',
        status: 'endorsement_review',
        notes: 'Nevada licenses C-1 plumbing contractors statewide via NSCB (individual journeyman plumber cards are local/county).',
      }),
    },
    'US-NH': {
      code: 'NH', key: 'US-NH', name: 'New Hampshire', country: 'US',
      electrical: stateRule({
        boardName: 'New Hampshire Electricians’ Board (OPLC)',
        boardUrl: 'https://www.oplc.nh.gov/electricians-board',
        verificationUrl: 'https://forms.nh.gov/licenseverification/',
        status: 'endorsement_review',
        notes: 'New Hampshire participates in multi-state electrical reciprocity (NERA + New England states) for active exam-earned licenses. Confirm on oplc.nh.gov.',
      }),
      plumbing: stateRule({
        boardName: 'New Hampshire Mechanical Safety & Licensing Board (OPLC)',
        boardUrl: 'https://www.oplc.nh.gov/mechanical-safety-and-licensing-board',
        verificationUrl: 'https://forms.nh.gov/licenseverification/',
        status: 'endorsement_review',
        notes: 'New Hampshire licenses journeyman and master plumbers statewide via OPLC. Confirm out-of-state endorsement rules directly with the Board.',
      }),
    },
    'US-NJ': {
      code: 'NJ', key: 'US-NJ', name: 'New Jersey', country: 'US',
      electrical: stateRule({
        boardName: 'New Jersey Board of Examiners of Electrical Contractors',
        boardUrl: 'https://www.njconsumeraffairs.gov/elec',
        verificationUrl: 'https://newjersey.mylicense.com/verification/',
        status: 'endorsement_review',
        notes: 'New Jersey licenses electrical contractors statewide (and registers qualified journeymen). Confirm reciprocity or exam requirements on njconsumeraffairs.gov.',
      }),
      plumbing: stateRule({
        boardName: 'New Jersey State Board of Examiners of Master Plumbers',
        boardUrl: 'https://www.njconsumeraffairs.gov/plu',
        verificationUrl: 'https://newjersey.mylicense.com/verification/',
        status: 'endorsement_review',
        notes: 'New Jersey licenses master plumbers statewide through Consumer Affairs. Confirm out-of-state application requirements directly on njconsumeraffairs.gov.',
      }),
    },
    'US-NM': {
      code: 'NM', key: 'US-NM', name: 'New Mexico', country: 'US',
      electrical: stateRule({
        boardName: 'New Mexico Construction Industries Division (RLD / CID)',
        boardUrl: 'https://www.rld.nm.gov/construction-industries/',
        verificationUrl: 'https://www.rld.nm.gov/construction-industries/',
        status: 'endorsement_review',
        notes: 'New Mexico licenses journeyman electricians (EE-98J) statewide via RLD/CID and participates in multi-state journeyman reciprocity. Confirm your state on rld.nm.gov.',
      }),
      plumbing: stateRule({
        boardName: 'New Mexico Construction Industries Division (RLD / CID)',
        boardUrl: 'https://www.rld.nm.gov/construction-industries/',
        verificationUrl: 'https://www.rld.nm.gov/construction-industries/',
        status: 'endorsement_review',
        notes: 'New Mexico licenses journeyman plumbers (JP) statewide via RLD/CID. Confirm current out-of-state endorsement or exam rules on rld.nm.gov.',
      }),
    },
    'US-NY': {
      code: 'NY', key: 'US-NY', name: 'New York', country: 'US',
      electrical: localRule('electrical', 'New York has no statewide electrician license. Licensing is issued at the city or county level (such as NYC DOB, Nassau, Suffolk, Westchester).'),
      plumbing: localRule('plumbing', 'New York has no statewide plumber license. Cities and counties (such as NYC DOB) issue local master and journeyman plumbing licenses.'),
    },
    'US-NC': {
      code: 'NC', key: 'US-NC', name: 'North Carolina', country: 'US',
      electrical: stateRule({
        boardName: 'North Carolina State Board of Examiners of Electrical Contractors',
        boardUrl: 'https://www.ncbeec.org/',
        verificationUrl: 'https://www.ncbeec.org/',
        status: 'endorsement_review',
        notes: 'North Carolina licenses electrical contractors statewide via NCBEEC (no statewide journeyman card). NCBEEC maintains contractor reciprocity with select states.',
      }),
      plumbing: stateRule({
        boardName: 'North Carolina State Board of Examiners of Plumbing, Heating & Fire Sprinkler Contractors',
        boardUrl: 'https://www.nclicensing.org/',
        verificationUrl: 'https://www.nclicensing.org/',
        status: 'no_reciprocity',
        notes: 'North Carolina licenses plumbing contractors statewide and does not offer plumbing license reciprocity; applicants must pass the NC Board exam.',
      }),
    },
    'US-ND': {
      code: 'ND', key: 'US-ND', name: 'North Dakota', country: 'US',
      electrical: stateRule({
        boardName: 'North Dakota State Electrical Board (NDSEB)',
        boardUrl: 'https://www.ndseb.com/licensing/reciprocal-license-agreements-requirements/',
        verificationUrl: 'https://www.ndseb.com/',
        status: 'verified_reciprocity',
        journeyman: ['AK', 'AR', 'CO', 'ID', 'IA', 'ME', 'MN', 'MT', 'NE', 'NH', 'SD', 'UT', 'WY'],
        master: ['IA', 'MN', 'SD'],
        notes: 'Journeyman reciprocity covers 13 states (Master covers IA, MN, SD) with an active exam-earned license held continuously for 1+ year and 8,000+ hours.',
      }),
      plumbing: stateRule({
        boardName: 'North Dakota State Plumbing Board',
        boardUrl: 'https://www.ndplumbingboard.com/',
        verificationUrl: 'https://www.ndplumbingboard.com/',
        status: 'endorsement_review',
        notes: 'North Dakota licenses journeyman and master plumbers statewide. Confirm current reciprocal states (such as MN/SD where applicable) directly with the Board.',
      }),
    },
    'US-OH': {
      code: 'OH', key: 'US-OH', name: 'Ohio', country: 'US',
      electrical: stateRule({
        boardName: 'Ohio Construction Industry Licensing Board (OCILB)',
        boardUrl: 'https://elicense3.com.ohio.gov/',
        verificationUrl: 'https://elicense3.com.ohio.gov/',
        status: 'endorsement_review',
        notes: 'Ohio licenses commercial electrical contractors statewide via OCILB (residential & journeyman cards are local). OCILB maintains contractor reciprocity with select states.',
      }),
      plumbing: stateRule({
        boardName: 'Ohio Construction Industry Licensing Board (OCILB)',
        boardUrl: 'https://elicense3.com.ohio.gov/',
        verificationUrl: 'https://elicense3.com.ohio.gov/',
        status: 'endorsement_review',
        notes: 'Ohio licenses commercial plumbing contractors statewide via OCILB (residential & journeyman plumber cards are issued locally).',
      }),
    },
    'US-OK': {
      code: 'OK', key: 'US-OK', name: 'Oklahoma', country: 'US',
      electrical: stateRule({
        boardName: 'Oklahoma Construction Industries Board (CIB) — Electrical',
        boardUrl: 'https://oklahoma.gov/cib.html',
        verificationUrl: 'https://oklahoma.gov/cib.html',
        status: 'endorsement_review',
        notes: 'Oklahoma licenses journeyman electricians and electrical contractors statewide and participates in multi-state reciprocity. Confirm your state on oklahoma.gov/cib.',
      }),
      plumbing: stateRule({
        boardName: 'Oklahoma Construction Industries Board (CIB) — Plumbing',
        boardUrl: 'https://oklahoma.gov/cib.html',
        verificationUrl: 'https://oklahoma.gov/cib.html',
        status: 'endorsement_review',
        notes: 'Oklahoma licenses journeyman plumbers and plumbing contractors statewide via CIB. Confirm out-of-state exam or reciprocity rules on oklahoma.gov/cib.',
      }),
    },
    'US-OR': {
      code: 'OR', key: 'US-OR', name: 'Oregon', country: 'US',
      electrical: stateRule({
        boardName: 'Oregon Building Codes Division (BCD)',
        boardUrl: 'https://www.oregon.gov/bcd/licensing/pages/reciprocal.aspx',
        verificationUrl: 'https://www.oregon.gov/bcd/licensing/pages/reciprocal.aspx',
        status: 'verified_reciprocity',
        journeyman: ['AR', 'ID', 'ME', 'MT', 'UT', 'WA', 'WY'],
        master: ['AR', 'UT'],
        notes: 'General Journeyman (J) reciprocity covers 7 states (Supervising (S) covers AR & UT). Requires 4-year apprenticeship (576 classroom hrs + 8,000 OJT hrs) and exam-earned license.',
      }),
      plumbing: stateRule({
        boardName: 'Oregon Building Codes Division (BCD)',
        boardUrl: 'https://www.oregon.gov/bcd/licensing/pages/reciprocal.aspx',
        verificationUrl: 'https://www.oregon.gov/bcd/licensing/pages/reciprocal.aspx',
        status: 'verified_reciprocity',
        journeyman: ['ID', 'MT'],
        master: [],
        notes: 'Journeyman Plumber (JP) reciprocity covers exam-earned Idaho and Montana licenses. Processing time is typically 4–6 weeks.',
      }),
    },
    'US-PA': {
      code: 'PA', key: 'US-PA', name: 'Pennsylvania', country: 'US',
      electrical: localRule('electrical', 'Pennsylvania has no statewide electrician license. Individual cities and boroughs (such as Philadelphia and Pittsburgh) issue local electrical licenses.'),
      plumbing: localRule('plumbing', 'Pennsylvania has no statewide plumber license. Individual municipalities (such as Philadelphia and Allegheny County) issue local plumbing licenses.'),
    },
    'US-RI': {
      code: 'RI', key: 'US-RI', name: 'Rhode Island', country: 'US',
      electrical: stateRule({
        boardName: 'Rhode Island Dept. of Labor and Training — Professional Regulation',
        boardUrl: 'https://dlt.ri.gov/regulation-and-safety/professional-regulation',
        verificationUrl: 'https://dlt.ri.gov/regulation-and-safety/professional-regulation',
        status: 'endorsement_review',
        notes: 'Rhode Island licenses journeyperson and master electricians statewide via DLT. Confirm out-of-state exam or endorsement rules on dlt.ri.gov.',
      }),
      plumbing: stateRule({
        boardName: 'Rhode Island Dept. of Labor and Training — Professional Regulation',
        boardUrl: 'https://dlt.ri.gov/regulation-and-safety/professional-regulation',
        verificationUrl: 'https://dlt.ri.gov/regulation-and-safety/professional-regulation',
        status: 'endorsement_review',
        notes: 'Rhode Island licenses journeyperson and master plumbers statewide via DLT. Confirm out-of-state licensing requirements directly on dlt.ri.gov.',
      }),
    },
    'US-SC': {
      code: 'SC', key: 'US-SC', name: 'South Carolina', country: 'US',
      electrical: stateRule({
        boardName: 'South Carolina LLR — Contractors’ Licensing Board',
        boardUrl: 'https://llr.sc.gov/clb/',
        verificationUrl: 'https://verify.llronline.com/LicLookup/Contractors/Contractor.aspx',
        status: 'endorsement_review',
        notes: 'South Carolina licenses electrical contractors statewide via LLR (journeyman cards are local/MASC). Check LLR for contractor trade-exam reciprocity.',
      }),
      plumbing: stateRule({
        boardName: 'South Carolina LLR — Contractors’ Licensing Board',
        boardUrl: 'https://llr.sc.gov/clb/',
        verificationUrl: 'https://verify.llronline.com/LicLookup/Contractors/Contractor.aspx',
        status: 'endorsement_review',
        notes: 'South Carolina licenses plumbing contractors statewide via LLR (individual journeyman cards are local/MASC). Confirm contractor reciprocity on llr.sc.gov.',
      }),
    },
    'US-SD': {
      code: 'SD', key: 'US-SD', name: 'South Dakota', country: 'US',
      electrical: stateRule({
        boardName: 'South Dakota Electrical Commission (DLR)',
        boardUrl: 'https://dlr.sd.gov/electrical/reciprocal_agreements.aspx',
        verificationUrl: 'https://dlr.sd.gov/electrical/default.aspx',
        status: 'verified_reciprocity',
        journeyman: ['AK', 'AR', 'CO', 'ID', 'IA', 'MN', 'MT', 'NE', 'NH', 'NM', 'ND', 'OK', 'TX', 'WY'],
        master: ['AR', 'ID', 'IA', 'MN', 'MT', 'NE', 'NH', 'ND', 'OK', 'TX'],
        notes: 'Journeyman reciprocity covers 14 states (Master/EC covers 10 states) with an active exam-earned license held for at least 1 year.',
      }),
      plumbing: stateRule({
        boardName: 'South Dakota Plumbing Commission (DLR)',
        boardUrl: 'https://dlr.sd.gov/plumbing/reciprocal_agreements.aspx',
        verificationUrl: 'https://dlr.sd.gov/plumbing/default.aspx',
        status: 'endorsement_review',
        notes: 'Per SDCL 36-25-21, South Dakota evaluates out-of-state exam-earned plumbing licenses for substantial code equivalence. Submit verification directly to the Commission.',
      }),
    },
    'US-TN': {
      code: 'TN', key: 'US-TN', name: 'Tennessee', country: 'US',
      electrical: stateRule({
        boardName: 'Tennessee Board for Licensing Contractors (TDCI)',
        boardUrl: 'https://www.tn.gov/commerce/regboards/contractors.html',
        verificationUrl: 'https://verify.tn.gov/',
        status: 'endorsement_review',
        notes: 'Tennessee licenses electrical contractors (CE) and Limited Licensed Electricians (LLE) statewide via TDCI (journeyman cards are local). Check TDCI for contractor reciprocity.',
      }),
      plumbing: stateRule({
        boardName: 'Tennessee Board for Licensing Contractors (TDCI)',
        boardUrl: 'https://www.tn.gov/commerce/regboards/contractors.html',
        verificationUrl: 'https://verify.tn.gov/',
        status: 'endorsement_review',
        notes: 'Tennessee licenses plumbing contractors (CMC-A) and Limited Licensed Plumbers (LLP) statewide via TDCI (journeyman cards are local).',
      }),
    },
    'US-TX': {
      code: 'TX', key: 'US-TX', name: 'Texas', country: 'US',
      electrical: stateRule({
        boardName: 'Texas Dept. of Licensing and Regulation (TDLR) — Electricians',
        boardUrl: 'https://www.tdlr.texas.gov/electricians/out-of-state.htm',
        verificationUrl: 'https://www.tdlr.texas.gov/LicenseSearch/',
        status: 'verified_reciprocity',
        journeyman: ['AL', 'AK', 'AR', 'ID', 'IA', 'NE', 'NM', 'OK', 'SD', 'WY'],
        master: ['AL', 'AR', 'IA', 'LA', 'MS', 'NE', 'NC', 'OH', 'TN'],
        notes: 'TDLR reciprocates Journeyman Electrician licenses from 10 states and Master Electrician licenses from 9 states when earned by state exam and held 1+ year.',
      }),
      plumbing: stateRule({
        boardName: 'Texas State Board of Plumbing Examiners (TSBPE)',
        boardUrl: 'https://tsbpe.texas.gov/',
        verificationUrl: 'https://tsbpe.texas.gov/',
        status: 'no_reciprocity',
        notes: 'Texas does not reciprocate out-of-state plumbing licenses. Out-of-state plumbers may apply to sit for the Texas exam after TSBPE verifies qualifying hours.',
      }),
    },
    'US-UT': {
      code: 'UT', key: 'US-UT', name: 'Utah', country: 'US',
      electrical: stateRule({
        boardName: 'Utah Division of Professional Licensing (DOPL) — Electrical',
        boardUrl: 'https://dopl.utah.gov/electrical/apply-for-a-license/journeyman-electrician/out-of-state-by-endorsement/',
        verificationUrl: 'https://secure.utah.gov/llv/search/index.html',
        status: 'endorsement_review',
        notes: 'Utah evaluates out-of-state electricians via DOPL’s official Endorsement Map. Check your state’s equivalence on dopl.utah.gov and request a Verification of Licensure.',
      }),
      plumbing: stateRule({
        boardName: 'Utah Division of Professional Licensing (DOPL) — Plumbing',
        boardUrl: 'https://dopl.utah.gov/plumbing/',
        verificationUrl: 'https://secure.utah.gov/llv/search/index.html',
        status: 'endorsement_review',
        notes: 'Utah evaluates out-of-state plumbers via DOPL’s Endorsement Map. Confirm whether your home state is listed as equivalent on dopl.utah.gov.',
      }),
    },
    'US-VT': {
      code: 'VT', key: 'US-VT', name: 'Vermont', country: 'US',
      electrical: stateRule({
        boardName: 'Vermont Division of Fire Safety — Electrical Licensing',
        boardUrl: 'https://firesafety.vermont.gov/licensing/electrical',
        verificationUrl: 'https://firesafety.vermont.gov/licensing/electrical',
        status: 'endorsement_review',
        notes: 'Vermont licenses journeyman and master electricians statewide via Fire Safety and maintains reciprocity with select New England/equivalent states.',
      }),
      plumbing: stateRule({
        boardName: 'Vermont Division of Fire Safety — Plumbing Licensing',
        boardUrl: 'https://firesafety.vermont.gov/licensing/plumbing',
        verificationUrl: 'https://firesafety.vermont.gov/licensing/plumbing',
        status: 'endorsement_review',
        notes: 'Vermont licenses journeyman and master plumbers statewide via Fire Safety. Confirm out-of-state reciprocity or exam rules on firesafety.vermont.gov.',
      }),
    },
    'US-VA': {
      code: 'VA', key: 'US-VA', name: 'Virginia', country: 'US',
      electrical: stateRule({
        boardName: 'Virginia DPOR — Board for Contractors (Tradesmen)',
        boardUrl: 'https://www.dpor.virginia.gov/Boards/Contractors',
        verificationUrl: 'https://www.dpor.virginia.gov/LicenseLookup',
        status: 'endorsement_review',
        notes: 'Virginia licenses journeyman and master electricians statewide via DPOR and maintains exam reciprocity with select states. Confirm on dpor.virginia.gov.',
      }),
      plumbing: stateRule({
        boardName: 'Virginia DPOR — Board for Contractors (Tradesmen)',
        boardUrl: 'https://www.dpor.virginia.gov/Boards/Contractors',
        verificationUrl: 'https://www.dpor.virginia.gov/LicenseLookup',
        status: 'endorsement_review',
        notes: 'Virginia licenses journeyman and master plumbers statewide via DPOR. Confirm current reciprocity or exam requirements on dpor.virginia.gov.',
      }),
    },
    'US-WA': {
      code: 'WA', key: 'US-WA', name: 'Washington', country: 'US',
      electrical: stateRule({
        boardName: 'Washington Dept. of Labor & Industries (L&I) — Electrical',
        boardUrl: 'https://www.lni.wa.gov/licensing-permits/electrical/electrical-licensing-exams-education/electrician',
        verificationUrl: 'https://secure.lni.wa.gov/verify/',
        status: 'verified_reciprocity',
        journeyman: ['OR'],
        master: [],
        notes: 'Washington reciprocates 01 General Journey Level electrical certificates with Oregon only. Electricians from all other states must have L&I verify hours and pass the WA exam.',
      }),
      plumbing: stateRule({
        boardName: 'Washington Dept. of Labor & Industries (L&I) — Plumbing',
        boardUrl: 'https://www.lni.wa.gov/licensing-permits/plumbing/plumber-certification/',
        verificationUrl: 'https://secure.lni.wa.gov/verify/',
        status: 'no_reciprocity',
        notes: 'Washington generally requires out-of-state plumbers to have hours verified by L&I and pass the Washington state plumbing exam. Confirm current status with L&I.',
      }),
    },
    'US-WV': {
      code: 'WV', key: 'US-WV', name: 'West Virginia', country: 'US',
      electrical: stateRule({
        boardName: 'West Virginia Office of the State Fire Marshal — Electrical',
        boardUrl: 'https://firemarshal.wv.gov/',
        verificationUrl: 'https://firemarshal.wv.gov/',
        status: 'endorsement_review',
        notes: 'West Virginia licenses journeyman and master electricians via the State Fire Marshal and offers reciprocity with select states. Confirm on firemarshal.wv.gov.',
      }),
      plumbing: stateRule({
        boardName: 'West Virginia Division of Labor — Plumber Licensing',
        boardUrl: 'https://labor.wv.gov/',
        verificationUrl: 'https://labor.wv.gov/',
        status: 'endorsement_review',
        notes: 'West Virginia licenses journeyman and master plumbers statewide via the Division of Labor. Confirm out-of-state exam or endorsement rules on labor.wv.gov.',
      }),
    },
    'US-WI': {
      code: 'WI', key: 'US-WI', name: 'Wisconsin', country: 'US',
      electrical: stateRule({
        boardName: 'Wisconsin DSPS — Electrical Credentialing',
        boardUrl: 'https://dsps.wi.gov/Pages/Professions/JourneymanElectrician/Default.aspx',
        verificationUrl: 'https://licensesearch.wi.gov/',
        status: 'endorsement_review',
        notes: 'Wisconsin licenses journeyman and master electricians statewide via DSPS. Confirm out-of-state endorsement or exam rules on dsps.wi.gov.',
      }),
      plumbing: stateRule({
        boardName: 'Wisconsin DSPS — Plumbing Credentialing',
        boardUrl: 'https://dsps.wi.gov/Pages/Professions/JourneymanPlumber/Default.aspx',
        verificationUrl: 'https://licensesearch.wi.gov/',
        status: 'endorsement_review',
        notes: 'Wisconsin licenses journeyman and master plumbers statewide via DSPS. Confirm current out-of-state exam requirements on dsps.wi.gov.',
      }),
    },
    'US-WY': {
      code: 'WY', key: 'US-WY', name: 'Wyoming', country: 'US',
      electrical: stateRule({
        boardName: 'Wyoming Dept. of Fire Prevention and Electrical Safety',
        boardUrl: 'https://wsfm.wyo.gov/electrical-safety',
        verificationUrl: 'https://wsfm.wyo.gov/electrical-safety',
        status: 'verified_reciprocity',
        journeyman: ['AK', 'AR', 'CO', 'ID', 'IA', 'ME', 'MN', 'MT', 'NE', 'NH', 'NM', 'ND', 'OK', 'OR', 'SD', 'TX', 'UT'],
        master: [],
        notes: 'Journeyman reciprocity covers 17 states with an active exam-earned license (70%+ score) held 1+ year and 8,000 OJT / 576 classroom hours. Master licenses require Wyoming exam.',
      }),
      plumbing: localRule('plumbing', 'Wyoming has no statewide plumber license. Cities and counties (such as Cheyenne, Casper, Jackson/Teton County) issue local plumbing licenses.'),
    },
  };

  const CODE_BY_NAME = {};
  for (const j of Object.values(JURISDICTIONS)) {
    CODE_BY_NAME[j.name.toUpperCase()] = j.code;
  }
  CODE_BY_NAME['WASHINGTON DC'] = 'DC';
  CODE_BY_NAME['WASHINGTON, DC'] = 'DC';
  CODE_BY_NAME['WASHINGTON D.C.'] = 'DC';
  CODE_BY_NAME['D.C.'] = 'DC';

  function resolveKey(region, country = 'US') {
    const c = String(country || 'US').trim().toUpperCase();
    const raw = String(region || '').trim().toUpperCase();
    if (!raw) return null;
    if (JURISDICTIONS[raw]) return raw;
    if (c === 'US' || c === 'USA' || c === 'UNITED STATES' || !c) {
      const code = JURISDICTIONS['US-' + raw] ? raw : CODE_BY_NAME[raw];
      return code ? 'US-' + code : null;
    }
    const candidate = c + '-' + raw;
    return JURISDICTIONS[candidate] ? candidate : null;
  }

  function getJurisdiction(region, country = 'US') {
    const k = resolveKey(region, country);
    return k ? JURISDICTIONS[k] : null;
  }

  function listJurisdictions(country = 'US') {
    const c = String(country || 'US').trim().toUpperCase();
    return Object.values(JURISDICTIONS)
      .filter((j) => !c || j.country === c)
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  function parseRegionFromLocation(text, explicitRegion) {
    if (explicitRegion) {
      const j = getJurisdiction(explicitRegion, 'US');
      if (j) return j.code;
    }
    const s = String(text || '').trim();
    if (!s) return null;
    const mComma = s.match(/,\s*([A-Za-z]{2})(?:\b|\s+\d{5})/);
    if (mComma) {
      const j = getJurisdiction(mComma[1], 'US');
      if (j) return j.code;
    }
    const mEnd = s.match(/(?:^|[\s,·/-])([A-Za-z]{2})$/);
    if (mEnd) {
      const j = getJurisdiction(mEnd[1], 'US');
      if (j) return j.code;
    }
    const up = s.toUpperCase();
    for (const [name, code] of Object.entries(CODE_BY_NAME)) {
      if (name.length >= 4 && up.includes(name)) return code;
    }
    return null;
  }

  function normalizeTrade(trade) {
    const t = String(trade || '').trim().toLowerCase();
    if (!t) return null;
    if (/electr|wireman|lineman|low.?volt/.test(t)) return 'electrical';
    if (/plumb|pipefit|gas.?fit/.test(t)) return 'plumbing';
    return null;
  }

  function isCredExpired(c) {
    if (!c || !c.expiresOn) return false;
    const t = Date.parse(String(c.expiresOn));
    if (!Number.isFinite(t)) return false;
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    return t < today.getTime();
  }

  function inferCredTrade(c) {
    if (!c) return null;
    return normalizeTrade(c.trade) || normalizeTrade(c.name) || normalizeTrade(c.issuer);
  }

  function inferCredLevel(c) {
    const lv = String(c?.licenseLevel || '').trim().toLowerCase();
    if (lv === 'master' || lv === 'journeyman' || lv === 'apprentice' || lv === 'contractor' || lv === 'residential') return lv;
    const nm = String(c?.name || '').toLowerCase();
    if (/master|supervis/.test(nm)) return 'master';
    if (/journey/.test(nm)) return 'journeyman';
    if (/apprentice/.test(nm)) return 'apprentice';
    if (/contractor/.test(nm)) return 'contractor';
    return 'journeyman';
  }

  function computeLeadTimeWarning(arrivalDate, rule, status) {
    if (!arrivalDate || status === 'already_licensed' || status === 'local_jurisdiction') return null;
    const parsed = Date.parse(String(arrivalDate) + (String(arrivalDate).length === 10 ? 'T00:00:00' : ''));
    if (!Number.isFinite(parsed)) return null;
    const now = new Date();
    now.setHours(0, 0, 0, 0);
    const diffDays = Math.ceil((parsed - now.getTime()) / 86400000);
    if (diffDays >= 0 && diffDays <= LEAD_TIME_DAYS) {
      const lead = rule?.leadTimeWeeks || '4–6 weeks';
      return 'Your arrival date is ' + (diffDays === 0 ? 'today' : diffDays === 1 ? '1 day away' : diffDays + ' days away') + ' (less than 6 weeks) — state board applications typically take ' + lead + '. Start early.';
    }
    return null;
  }

  function evaluate({ destRegion, destCountry = 'US', trade, credentials = [], arrivalDate = null } = {}) {
    const dest = getJurisdiction(destRegion, destCountry);
    const tradeKey = normalizeTrade(trade) || 'electrical';
    const tradeName = tradeKey === 'plumbing' ? 'Plumbing' : 'Electrical';
    if (!dest) return null;

    const rule = dest[tradeKey];
    const activeCreds = (Array.isArray(credentials) ? credentials : []).filter((c) => {
      if (!c || isCredExpired(c)) return false;
      const reg = getJurisdiction(c.region, 'US');
      if (!reg) return false;
      const ct = inferCredTrade(c);
      return ct === tradeKey || (!ct && c.kind === 'license');
    });

    const tradeCreds = activeCreds.filter((c) => inferCredTrade(c) === tradeKey);
    const relevantCreds = tradeCreds.length ? tradeCreds : activeCreds.filter((c) => c.kind === 'license');

    const destMatch = relevantCreds.find((c) => getJurisdiction(c.region, 'US')?.code === dest.code) || null;
    const homeCred = relevantCreds.find((c) => getJurisdiction(c.region, 'US')?.code !== dest.code) || relevantCreds[0] || null;
    const homeJurisdiction = homeCred ? getJurisdiction(homeCred.region, 'US') : null;
    const homeRule = homeJurisdiction ? homeJurisdiction[tradeKey] : null;

    const jmList = rule.reciprocity?.journeyman || [];
    const msList = rule.reciprocity?.master || [];

    const baseChecklist = [
      'Active, exam-earned home-state ' + tradeName.toLowerCase() + ' license in good standing',
      'Official License Verification / Letter of Good Standing from your home state board',
      'Documented work hours & employer history (included in your Kallus Prep Packet PDF)',
    ];

    let status, badge, tone, headline, summary, matchedCred = null, checklist = baseChecklist;

    if (destMatch) {
      status = 'already_licensed';
      badge = 'Licensed in ' + dest.code;
      tone = 'ok';
      matchedCred = destMatch;
      headline = 'You already have an active ' + dest.name + ' license on file';
      summary = 'Your Passport lists ' + (destMatch.name || dest.code + ' ' + tradeName + ' license') + ' in ' + dest.name + '. Keep your renewal date current and carry your card on site.';
      checklist = ['Confirm your license is active and in good standing before pulling permits or starting work'];
    } else if (rule.scope === 'local' || rule.status === 'local_jurisdiction') {
      status = 'local_jurisdiction';
      badge = 'Local city / county';
      tone = 'neutral';
      headline = dest.name + ' licenses ' + tradeName.toLowerCase() + ' locally';
      summary = rule.notes;
      checklist = [
        'Contact the city or county building department where your jobsite is located',
        'Bring your current state license card and documented work hours (Kallus Prep Packet PDF)',
      ];
    } else {
      // Check verified reciprocity match against worker's saved credentials
      let recMatch = null;
      let recCaveat = null;
      for (const c of relevantCreds) {
        const cCode = getJurisdiction(c.region, 'US')?.code;
        if (!cCode || cCode === dest.code) continue;
        const lvl = inferCredLevel(c);
        const listForLevel = lvl === 'master' ? (msList.length ? msList : jmList) : jmList;
        const levelMatched = lvl === 'master' ? msList.includes(cCode) : jmList.includes(cCode);
        const fallsBackToJm = lvl === 'master' && !msList.includes(cCode) && jmList.includes(cCode);
        if (levelMatched || fallsBackToJm) {
          if (c.earnedBy === 'reciprocity' && rule.examEarnedRequired) {
            recCaveat = { cred: c, code: cCode, level: lvl, fallsBackToJm };
          } else {
            recMatch = { cred: c, code: cCode, level: lvl, fallsBackToJm };
            break;
          }
        }
      }

      if (recMatch) {
        const originName = getJurisdiction(recMatch.code, 'US')?.name || recMatch.code;
        status = 'reciprocity_match';
        badge = 'Reciprocity path';
        tone = 'ok';
        matchedCred = recMatch.cred;
        headline = originName + ' → ' + dest.name + ' ' + tradeName + ' reciprocity';
        summary = recMatch.fallsBackToJm
          ? dest.name + ' lists ' + originName + ' for Journeyman reciprocity (Master reciprocity is not listed). ' + rule.notes
          : dest.name + ' lists ' + originName + ' for ' + (recMatch.level === 'master' ? 'Master' : 'Journeyman') + ' ' + tradeName.toLowerCase() + ' reciprocity. ' + rule.notes;
      } else if (recCaveat) {
        const originName = getJurisdiction(recCaveat.code, 'US')?.name || recCaveat.code;
        status = 'reciprocity_origin_caveat';
        badge = 'Exam-earned required';
        tone = 'warn';
        matchedCred = recCaveat.cred;
        headline = 'Reciprocal-on-reciprocal caveat (' + originName + ' → ' + dest.name + ')';
        summary = 'Your ' + originName + ' license is marked as earned by reciprocity. Most boards—including ' + dest.name + '—require your license to be earned by state exam in the reciprocating state. Check whether your original exam state reciprocates with ' + dest.name + ', or confirm directly with the board.';
        checklist = [
          'Verify whether your original exam-earned state is on ' + dest.name + '’s reciprocal list',
          'Request a Letter of Good Standing from your original exam state board',
          'Confirm eligibility with ' + rule.boardName + ' before paying non-refundable fees',
        ];
      } else if (!relevantCreds.length) {
        status = 'no_home_license';
        badge = rule.status === 'verified_reciprocity' ? 'Reciprocity available' : (rule.status === 'no_reciprocity' ? 'State exam required' : 'Board review');
        tone = rule.status === 'no_reciprocity' ? 'warn' : 'neutral';
        headline = dest.name + ' ' + tradeName + ' licensing';
        summary = rule.notes + ' Add your active home-state license in Passport → Certs to match it automatically.';
      } else {
        status = 'exam_or_board_review';
        badge = rule.status === 'no_reciprocity' || rule.status === 'verified_reciprocity' ? 'Exam or board review' : 'Board review';
        tone = 'warn';
        const homeName = homeJurisdiction ? homeJurisdiction.name : 'your saved state';
        if (rule.status === 'verified_reciprocity') {
          headline = 'No direct ' + homeName + ' → ' + dest.name + ' reciprocity listed';
          summary = dest.name + ' does not list ' + homeName + ' on its reciprocal ' + tradeName.toLowerCase() + ' agreement. ' + rule.notes;
        } else if (rule.status === 'no_reciprocity') {
          headline = dest.name + ' requires a state exam';
          summary = rule.notes;
        } else {
          headline = 'Check ' + dest.name + ' board endorsement rules';
          summary = rule.notes;
        }
      }
    }

    const leadTimeWarning = computeLeadTimeWarning(arrivalDate, rule, status);

    return {
      status,
      badge,
      tone,
      headline,
      summary,
      tradeKey,
      tradeName,
      dest,
      rule,
      matchedCred,
      homeCred: matchedCred || homeCred,
      homeJurisdiction: matchedCred ? getJurisdiction(matchedCred.region, 'US') : homeJurisdiction,
      homeRule: matchedCred ? (getJurisdiction(matchedCred.region, 'US')?.[tradeKey] || null) : homeRule,
      reciprocalStates: { journeyman: jmList, master: msList },
      checklist,
      leadTimeWarning,
      verifiedDate: rule.verifiedDate || VERIFIED_DATE,
      datasetVersion: DATASET_VERSION,
    };
  }

  root.KallusLicensing = Object.freeze({
    DATASET_VERSION,
    VERIFIED_DATE,
    JURISDICTIONS,
    resolveKey,
    getJurisdiction,
    listJurisdictions,
    parseRegionFromLocation,
    normalizeTrade,
    evaluate,
  });
})(typeof window !== 'undefined' ? window : globalThis);
