export type PracticalSubject =
  | 'Physics'
  | 'Chemistry'
  | 'Biology'
  | 'Agricultural Science'
  | 'Computer Studies';

export const PRACTICAL_SUBJECTS: PracticalSubject[] = [
  'Physics',
  'Chemistry',
  'Biology',
  'Agricultural Science',
  'Computer Studies',
];

export interface StarterPracticalSpec {
  subjectName: PracticalSubject;
  classLevel: string;
  title: string;
  summary: string;
  durationMinutes: number;
  simulationKey: string;
  apparatus: string[];
  steps: Array<{ timestampSec: number; heading: string; detail: string; caution?: string }>;
  expectedObservation: string;
  safetyNotes: string;
  defaultReadings: Array<{ label: string; value: string }>;
}

export const STARTER_SCIENCE_PRACTICALS: StarterPracticalSpec[] = [
  // PHYSICS
  {
    subjectName: 'Physics',
    classLevel: 'SS1–SS3',
    title: 'Simple Pendulum & Acceleration Due to Gravity (g)',
    summary:
      'Determine acceleration due to gravity g by measuring periodic time T across five pendulum lengths L and plotting T² against L.',
    durationMinutes: 14,
    simulationKey: 'physics_pendulum',
    apparatus: [
      'Retort stand and boss-head clamp',
      'Split cork and inextensible cotton thread (1.2 m)',
      'Brass pendulum bob',
      'Metre rule (mm calibration)',
      'Digital stopwatch (0.01 s precision)',
    ],
    steps: [
      {
        timestampSec: 0,
        heading: 'Clamp Thread & Measure Length L',
        detail: 'Suspend the brass bob between the split cork halves and adjust effective length L from cork base to bob centre to 80.0 cm.',
      },
      {
        timestampSec: 20,
        heading: 'Small Angular Displacement (< 10°)',
        detail: 'Displace the bob gently by a small angle (under 10°) to maintain simple harmonic motion without conical swing.',
        caution: 'Avoid large angles above 15°, which distort sin θ ≈ θ.',
      },
      {
        timestampSec: 42,
        heading: 'Time 20 Complete Oscillations',
        detail: 'Use a vertical reference fiducial pin at equilibrium; start the stopwatch as the bob passes equilibrium and count 20 full to-and-fro cycles.',
      },
      {
        timestampSec: 65,
        heading: 'Repeat & Compute T and T²',
        detail: 'Take two timing runs (t₁, t₂) for each length L = 80, 70, 60, 50, 40 cm. Compute mean t, period T = t / 20, and T².',
      },
      {
        timestampSec: 82,
        heading: 'Plot T² vs L Graph',
        detail: 'Draw the best-fit straight line passing through the origin and calculate slope S = ΔT² / ΔL, then g = 4π² / S ≈ 9.8 m s⁻².',
      },
    ],
    expectedObservation:
      'T² increases linearly with L. Slope S ≈ 4.03 s²/m yields g ≈ 9.80 m s⁻² within ±2% experimental uncertainty.',
    safetyNotes: 'Ensure the retort stand base is weighted or clamped to the bench so it does not topple during oscillation.',
    defaultReadings: [
      { label: 'L = 80.0 cm (t₁, t₂)', value: '35.80 s, 35.92 s → T = 1.79 s' },
      { label: 'L = 60.0 cm (t₁, t₂)', value: '31.04 s, 31.12 s → T = 1.55 s' },
      { label: 'Slope (ΔT² / ΔL)', value: '4.03 s² m⁻¹ → g = 9.79 m s⁻²' },
    ],
  },
  {
    subjectName: 'Physics',
    classLevel: 'SS2–SS3',
    title: 'Verification of Ohm’s Law & Unknown Resistor',
    summary:
      'Investigate the linear V–I relationship across a constantan wire resistor using an ammeter, voltmeter, and rheostat.',
    durationMinutes: 12,
    simulationKey: 'physics_ohms_law',
    apparatus: [
      '2V – 6V DC power supply / dry cells',
      'Standard ammeter (0–2 A) & voltmeter (0–5 V)',
      'Sliding rheostat (0–50 Ω)',
      'Unknown resistance coil Rₓ & plug key',
      'Connecting copper leads',
    ],
    steps: [
      {
        timestampSec: 0,
        heading: 'Check Zero Errors & Wire Series Loop',
        detail: 'Verify zero pointer alignment on both meters, then connect battery, key, rheostat, ammeter, and Rₓ in series.',
      },
      {
        timestampSec: 22,
        heading: 'Connect Voltmeter in Parallel',
        detail: 'Attach the voltmeter directly across the terminals of Rₓ with matching positive/negative polarity.',
        caution: 'Keep the key open while adjusting leads to prevent overheating the resistance wire.',
      },
      {
        timestampSec: 46,
        heading: 'Vary Rheostat & Record 5 Pairs',
        detail: 'Close the key briefly for five rheostat positions, reading current I (A) and potential difference V (V) simultaneously.',
      },
      {
        timestampSec: 70,
        heading: 'Plot V against I & Find Resistance',
        detail: 'Plot V (y-axis) vs I (x-axis). The straight line through the origin has slope equal to resistance Rₓ in Ohms (Ω).',
      },
    ],
    expectedObservation: 'The V–I curve is a straight line through the origin, confirming Ohm’s law at constant temperature.',
    safetyNotes: 'Open the plug key between readings so Joule heating does not raise the temperature and resistance of the coil.',
    defaultReadings: [
      { label: 'Trial 1 (I / V)', value: '0.20 A / 0.98 V' },
      { label: 'Trial 3 (I / V)', value: '0.60 A / 2.95 V' },
      { label: 'Calculated Resistance R', value: '4.92 Ω' },
    ],
  },
  {
    subjectName: 'Physics',
    classLevel: 'SS1–SS3',
    title: 'Glass Prism Refraction & Minimum Deviation',
    summary:
      'Trace light rays through a 60° triangular glass prism with optical pins to determine the angle of minimum deviation and refractive index.',
    durationMinutes: 15,
    simulationKey: 'physics_prism',
    apparatus: [
      '60° equilateral triangular glass prism',
      'Drawing board & white A4 sheets',
      '4 optical pins & protractor',
      '30 cm ruler & sharp pencil',
    ],
    steps: [
      {
        timestampSec: 0,
        heading: 'Outline Prism & Draw Normal',
        detail: 'Trace prism ABC on paper, mark normal N at face AB, and draw incident ray at i = 35°.',
      },
      {
        timestampSec: 28,
        heading: 'Align Two Object Pins P₁, P₂',
        detail: 'Place pins P₁ and P₂ vertically at least 6 cm apart along the incident ray.',
      },
      {
        timestampSec: 54,
        heading: 'Locate Emergent Ray with P₃, P₄',
        detail: 'Look through face AC and align pins P₃ and P₄ so all four pin bases appear in one straight line.',
      },
      {
        timestampSec: 78,
        heading: 'Measure Deviation D for 5 Angles',
        detail: 'Repeat for i = 40°, 45°, 50°, 55°. Plot D vs i to read Dₘᵢₙ and compute n = sin((A + Dₘᵢₙ)/2) / sin(A/2).',
      },
    ],
    expectedObservation: 'Deviation D drops to a U-shaped minimum Dₘᵢₙ ≈ 38° around i ≈ 49°, giving refractive index n ≈ 1.51.',
    safetyNotes: 'Handle glass prism edges and sharp optical pins carefully on the cork drawing board.',
    defaultReadings: [
      { label: 'Prism Angle A', value: '60.0°' },
      { label: 'Minimum Deviation Dₘᵢₙ', value: '38.0°' },
      { label: 'Refractive Index n', value: '1.51' },
    ],
  },

  // CHEMISTRY
  {
    subjectName: 'Chemistry',
    classLevel: 'SS1–SS3',
    title: 'Acid–Base Volumetric Titration (HCl vs Na₂CO₃)',
    summary:
      'Standardize dilute hydrochloric acid against 0.05 mol/dm³ sodium trioxocarbonate(IV) solution using Methyl Orange indicator.',
    durationMinutes: 15,
    simulationKey: 'chemistry_titration',
    apparatus: [
      '50.00 cm³ burette & retort clamp',
      '25.00 cm³ pipette & pipette filler',
      '250 cm³ conical flasks & white tile',
      'Methyl Orange indicator dropper',
      'Standard Na₂CO₃ solution & dilute HCl (Solution A)',
    ],
    steps: [
      {
        timestampSec: 0,
        heading: 'Rinse & Fill Burette with Acid A',
        detail: 'Rinse the burette with distilled water, then acid A. Clamp vertically, remove air bubbles from the jet, and record initial reading.',
        caution: 'Always read the lower meniscus at eye level.',
      },
      {
        timestampSec: 24,
        heading: 'Pipette 25.0 cm³ Alkali B + Indicator',
        detail: 'Transfer 25.00 cm³ of Na₂CO₃ into a clean conical flask over a white tile and add 2 drops of Methyl Orange (yellow).',
      },
      {
        timestampSec: 48,
        heading: 'Perform Rough & Concordant Titrations',
        detail: 'Swirl steadily as acid runs in; slow down to single drops near the endpoint until solution turns permanent orange-pink.',
      },
      {
        timestampSec: 72,
        heading: 'Compute Average Titre & Molarity',
        detail: 'Average two concordant titres within ±0.20 cm³ and apply CₐVₐ / C_bV_b = 2 / 1 from 2HCl + Na₂CO₃ → 2NaCl + H₂O + CO₂.',
      },
    ],
    expectedObservation: 'Solution changes sharply from golden-yellow to pale orange-pink at equivalence point (~22.40 cm³).',
    safetyNotes: 'Never pipette chemicals by mouth; use a pipette filler bulb and wear lab goggles.',
    defaultReadings: [
      { label: 'Rough Titre', value: '22.80 cm³' },
      { label: 'Concordant Titres (1 & 2)', value: '22.40 cm³, 22.45 cm³ (Mean: 22.43 cm³)' },
      { label: 'Concentration of HCl', value: '0.111 mol dm⁻³' },
    ],
  },
  {
    subjectName: 'Chemistry',
    classLevel: 'SS2–SS3',
    title: 'Qualitative Salt Analysis (Cation & Anion Tests)',
    summary:
      'Identify unknown hydrated inorganic salts using NaOH(aq), NH₃(aq), BaCl₂/HCl, and AgNO₃/HNO₃ confirmatory reagents.',
    durationMinutes: 14,
    simulationKey: 'chemistry_salt_analysis',
    apparatus: [
      'Pyrex test tubes & wooden rack',
      'Bunsen burner & holder',
      'Red & blue litmus paper',
      'NaOH(aq), NH₃(aq), dilute HCl, BaCl₂(aq), AgNO₃(aq)',
    ],
    steps: [
      {
        timestampSec: 0,
        heading: 'Dissolve Sample & Check Solubility',
        detail: 'Dissolve one spatula of Salt C in 10 cm³ distilled water; observe colour (blue/green/white) and test pH with litmus.',
      },
      {
        timestampSec: 26,
        heading: 'Add NaOH(aq) in Drops, Then Excess',
        detail: 'Observe precipitate colour (blue Cu²⁺, green Fe²⁺, reddish-brown Fe³⁺, white Zn²⁺/Pb²⁺/Al³⁺) and solubility in excess alkali.',
      },
      {
        timestampSec: 52,
        heading: 'Confirm with Aqueous Ammonia NH₃(aq)',
        detail: 'Blue precipitate dissolving in excess NH₃ to deep-blue tetraamminecopper(II) confirms Cu²⁺; white ppt soluble in excess confirms Zn²⁺.',
      },
      {
        timestampSec: 76,
        heading: 'Anion Test (BaCl₂ + HCl / AgNO₃)',
        detail: 'White precipitate insoluble in dilute HCl confirms SO₄²⁻; curdy white ppt soluble in NH₃(aq) confirms Cl⁻.',
      },
    ],
    expectedObservation: 'Distinctive gelatinous/crystalline precipitates and gas effervescence (CO₂ turns lime water milky) identify each ion.',
    safetyNotes: 'Point test tubes away from yourself and classmates when heating; handle dilute acids with care.',
    defaultReadings: [
      { label: 'Sample + NaOH(aq)', value: 'Gelatinous blue ppt, insoluble in excess → Cu²⁺ suspected' },
      { label: 'Sample + NH₃(aq)', value: 'Pale blue ppt dissolves to deep royal-blue solution → Cu²⁺ confirmed' },
      { label: 'Sample + BaCl₂ + HCl', value: 'Thick white ppt insoluble in HCl → SO₄²⁻ confirmed' },
    ],
  },
  {
    subjectName: 'Chemistry',
    classLevel: 'SS2–SS3',
    title: 'Rate of Reaction: Concentration & Temperature Effect',
    summary:
      'Measure the disappearing-cross timing as sodium thiosulphate reacts with dilute HCl to precipitate colloidal sulphur.',
    durationMinutes: 11,
    simulationKey: 'chemistry_reaction_rate',
    apparatus: [
      '250 cm³ conical flask & paper marked with black X',
      '0.1 mol/dm³ Na₂S₂O₃ & 1.0 mol/dm³ HCl',
      'Measuring cylinders (50 cm³ & 10 cm³)',
      'Stopwatch',
    ],
    steps: [
      {
        timestampSec: 0,
        heading: 'Prepare 50 cm³ Thiosulphate Flask',
        detail: 'Measure 50 cm³ Na₂S₂O₃ into the conical flask and place directly over the black X mark on white paper.',
      },
      {
        timestampSec: 30,
        heading: 'Add 10 cm³ HCl & Start Timer',
        detail: 'Pour in 10 cm³ HCl, swirl once, and start the stopwatch until colloidal sulphur completely obscures the X viewed from above.',
      },
      {
        timestampSec: 60,
        heading: 'Dilute Across 5 Concentrations',
        detail: 'Repeat using 40, 30, 20, 10 cm³ of Na₂S₂O₃ made up to 50 cm³ with distilled water, and plot 1/t vs concentration.',
      },
    ],
    expectedObservation: 'Higher concentration increases collision frequency, giving a straight line for rate (1/t) vs volume of Na₂S₂O₃.',
    safetyNotes: 'Conduct in a ventilated lab as small amounts of SO₂ gas are evolved; rinse flasks promptly.',
    defaultReadings: [
      { label: '50 cm³ Na₂S₂O₃', value: '24 s → Rate 1/t = 0.0417 s⁻¹' },
      { label: '30 cm³ Na₂S₂O₃ + 20 cm³ H₂O', value: '41 s → Rate 1/t = 0.0244 s⁻¹' },
    ],
  },

  // BIOLOGY
  {
    subjectName: 'Biology',
    classLevel: 'SS1–SS3',
    title: 'Biochemical Food Tests (Starch, Reducing Sugar, Protein & Lipid)',
    summary:
      'Execute Benedict’s, Iodine, Biuret, and Sudan III / Emulsion tests on extracted yam, glucose, egg albumen, and groundnut oil.',
    durationMinutes: 13,
    simulationKey: 'biology_food_tests',
    apparatus: [
      'Iodine solution, Benedict’s reagent, 1% CuSO₄ + NaOH (Biuret)',
      'Sudan III stain / Ethanol',
      'Test tubes, boiling water bath, mortar & pestle',
      'Food extracts: Starch, Glucose, Egg Albumen, Groundnut Oil',
    ],
    steps: [
      {
        timestampSec: 0,
        heading: 'Starch Test (Iodine Solution)',
        detail: 'Add 3 drops of brown iodine solution to 2 cm³ food suspension. Blue-black coloration confirms starch.',
      },
      {
        timestampSec: 24,
        heading: 'Reducing Sugar Test (Benedict’s Reagent)',
        detail: 'Mix equal volumes of food extract and blue Benedict’s reagent; heat in a boiling water bath for 3 minutes.',
        caution: 'Heat gently in a water bath rather than direct flame to avoid bumping.',
      },
      {
        timestampSec: 48,
        heading: 'Protein Test (Biuret Method)',
        detail: 'Add 2 cm³ 10% NaOH followed by 3 drops of 1% CuSO₄ solution without heating; shake to observe violet/purple colour.',
      },
      {
        timestampSec: 72,
        heading: 'Fats & Oils (Translucent & Sudan III Test)',
        detail: 'Rub oil on filter paper for permanent translucent spot, or shake extract with Sudan III to form a stained red upper ring.',
      },
    ],
    expectedObservation: 'Blue-black (starch), brick-red precipitate (glucose), violet-purple (protein), and red oil layer (lipids).',
    safetyNotes: 'Handle corrosive NaOH carefully and use test-tube holders when removing tubes from the water bath.',
    defaultReadings: [
      { label: 'Yam Extract + Iodine', value: 'Blue-black colour → Starch present' },
      { label: 'Glucose + Benedict’s (heated)', value: 'Blue → Green → Yellow → Brick-red ppt' },
      { label: 'Albumen + NaOH + CuSO₄', value: 'Deep purple / violet ring → Protein present' },
    ],
  },
  {
    subjectName: 'Biology',
    classLevel: 'SS1–SS3',
    title: 'Microscopy of Plant (Onion Epidermis) & Freshwater Microbes',
    summary:
      'Prepare wet-mount slides stained with Iodine/Methylene Blue and inspect cell walls, nuclei, and pond microorganisms under 100x–400x.',
    durationMinutes: 12,
    simulationKey: 'biology_microscopy',
    apparatus: [
      'Phone-camera digital microscope / compound light microscope',
      'Glass slides, coverslips & forceps',
      'Fresh onion bulb & pond water drop',
      'Iodine & Methylene blue stain',
    ],
    steps: [
      {
        timestampSec: 0,
        heading: 'Peel Transparent Onion Epidermis',
        detail: 'Use forceps to strip a thin inner epidermis layer from a fleshy onion scale and lay flat in a drop of water on a slide.',
      },
      {
        timestampSec: 28,
        heading: 'Stain & Lower Coverslip at 45°',
        detail: 'Add one drop of iodine stain and lower the coverslip slowly at 45° with a mounted needle to expel air bubbles.',
      },
      {
        timestampSec: 56,
        heading: 'Focus with 10x then 40x Objective',
        detail: 'Mount under our Phone Camera Microscope studio, calibrate brightness and focus slider, and capture annotated cell photomicrographs.',
      },
    ],
    expectedObservation: 'Polygonal plant cells with rigid cellulose walls, stained amber nuclei, and large central vacuoles become sharply resolved.',
    safetyNotes: 'Handle thin glass coverslips carefully and wipe lenses only with lens tissue.',
    defaultReadings: [
      { label: 'Magnification Used', value: '400x (40x Objective + 10x Eyepiece)' },
      { label: 'Structures Observed', value: 'Cell wall, cytoplasm, darkly stained nucleus' },
    ],
  },
  {
    subjectName: 'Biology',
    classLevel: 'SS1–SS3',
    title: 'Osmosis in Living Potato Tissue Cylinders',
    summary:
      'Measure change in length and turgidity of peeled potato strips immersed in distilled water versus concentrated sucrose solutions.',
    durationMinutes: 13,
    simulationKey: 'biology_osmosis',
    apparatus: [
      'Fresh Irish potato & cork borer',
      'Distilled water, 10% and 30% sucrose solutions',
      'Three beakers, ruler & blotting paper',
    ],
    steps: [
      {
        timestampSec: 0,
        heading: 'Cut Three Equal 4.0 cm Potato Strips',
        detail: 'Use a cork borer and razor to cut three uniform 40 mm cylinders; blot dry and record initial texture and length.',
      },
      {
        timestampSec: 32,
        heading: 'Immerse in Hypotonic, Isotonic & Hypertonic Media',
        detail: 'Place one strip each in distilled water, 10% sucrose, and 30% sucrose for 30 minutes.',
      },
      {
        timestampSec: 64,
        heading: 'Re-measure & Compare Turgidity',
        detail: 'Strip in water swells and feels rigid (+2–3 mm); strip in 30% sucrose becomes flaccid and shrinks (−3–4 mm) via exosmosis.',
      },
    ],
    expectedObservation: 'Water moves across semi-permeable cell membranes from higher water potential to lower water potential.',
    safetyNotes: 'Cut potato tissue away from fingers on a clean dissecting board.',
    defaultReadings: [
      { label: 'Distilled Water Strip', value: '40.0 mm → 42.5 mm (Rigid / Turgid)' },
      { label: '30% Sucrose Strip', value: '40.0 mm → 36.5 mm (Flaccid / Plasmolyzed)' },
    ],
  },

  // AGRICULTURAL SCIENCE
  {
    subjectName: 'Agricultural Science',
    classLevel: 'SS1–SS3',
    title: 'Soil Texture Sedimentation & Mechanical Analysis',
    summary:
      'Separate gravel, sand, silt, clay, and humus fractions in farm soil by water sedimentation to classify soil textural triangle.',
    durationMinutes: 12,
    simulationKey: 'agri_soil_texture',
    apparatus: [
      '250 cm³ graduated measuring cylinder with stopper',
      'Garden soil sample (50 g) & Calgon/dispersing water',
      'Ruler & Soil Textural Triangle chart',
    ],
    steps: [
      {
        timestampSec: 0,
        heading: 'Add Soil & Water to Graduated Cylinder',
        detail: 'Place 50 cm³ air-dried sieved soil into a 250 cm³ measuring cylinder and top up with water to 200 cm³.',
      },
      {
        timestampSec: 28,
        heading: 'Shake Vigorously & Stand Upright',
        detail: 'Stopper tightly, shake thoroughly for 2 minutes to disperse soil aggregates, then set down undisturbed.',
      },
      {
        timestampSec: 56,
        heading: 'Measure Settled Layers After 1 hr / 24 hr',
        detail: 'Record coarse sand (bottom), fine sand, silt, fine clay (top layer), and floating organic humus; compute % of each.',
      },
    ],
    expectedObservation: 'Particles settle strictly by Stokes’ Law density/size: coarse sand first, silt second, colloidal clay slowest, humus floating.',
    safetyNotes: 'Wash hands thoroughly after handling raw agricultural soil samples.',
    defaultReadings: [
      { label: 'Sand Layer (%)', value: '58%' },
      { label: 'Silt Layer (%)', value: '24%' },
      { label: 'Clay Layer (%) → Classification', value: '18% → Sandy Loam (Ideal arable soil)' },
    ],
  },
  {
    subjectName: 'Agricultural Science',
    classLevel: 'SS1–SS3',
    title: 'Soil pH & Water-Holding Capacity Experiment',
    summary:
      'Determine soil acidity/alkalinity using Universal Indicator and compare drainage/retention across sandy, clay, and loamy soils.',
    durationMinutes: 11,
    simulationKey: 'agri_soil_ph',
    apparatus: [
      '3 filter funnels, cotton wool & 3 measuring cylinders',
      'Sandy, Clay, and Loamy soil samples (50 g each)',
      'Universal indicator & pH colour chart',
    ],
    steps: [
      {
        timestampSec: 0,
        heading: 'Set Up Three Drainage Funnels',
        detail: 'Plug three funnels lightly with cotton wool, add 50 g each of sand, clay, and loam, and pour 50 cm³ water simultaneously.',
      },
      {
        timestampSec: 34,
        heading: 'Measure Drained Water Volume',
        detail: 'After 15 minutes, record filtrate volume collected below each soil to determine water retained = 50 cm³ − filtrate.',
      },
      {
        timestampSec: 66,
        heading: 'Test Filtrate Soil pH',
        detail: 'Add 3 drops of Universal Indicator to settled soil filtrate and match against pH 4–10 chart (optimal crops: pH 6.0–7.0).',
      },
    ],
    expectedObservation: 'Sand drains fastest (lowest retention); clay retains most water (poor aeration); loam balances drainage and pH ~6.5.',
    safetyNotes: 'Dispose of soil slurries in garden waste rather than laboratory sinks to prevent pipe blockage.',
    defaultReadings: [
      { label: 'Water Retained (Sand / Loam / Clay)', value: '12 cm³ / 26 cm³ / 38 cm³' },
      { label: 'Soil pH Reading', value: 'pH 6.4 (Slightly Acidic — Good for Maize/Yam)' },
    ],
  },
  {
    subjectName: 'Agricultural Science',
    classLevel: 'SS2–SS3',
    title: 'Seed Viability & Germination Percentage Test',
    summary:
      'Test maize and cowpea seed lot viability via floatation and wet-blotting paper germination tray counts.',
    durationMinutes: 10,
    simulationKey: 'agri_seed_viability',
    apparatus: [
      '50 maize or cowpea seeds & beaker of water',
      'Petri dishes lined with moistened filter paper',
      'Labels & marker',
    ],
    steps: [
      {
        timestampSec: 0,
        heading: 'Floatation Pre-Screen',
        detail: 'Submerge seeds in water; viable dense seeds sink while hollow/weevil-damaged seeds float.',
      },
      {
        timestampSec: 34,
        heading: 'Arrange 20 Seeds in Moist Petri Dish',
        detail: 'Space 20 sunken seeds evenly on damp cotton/filter paper at room temperature (26–30 °C) and keep moist daily.',
      },
      {
        timestampSec: 68,
        heading: 'Count Radicle Emergence at Day 5',
        detail: 'Count sprouted seeds and compute Germination % = (Seeds Germinated / Total Planted) × 100.',
      },
    ],
    expectedObservation: 'Healthy certified seed lots exhibit ≥ 85% radicle and plumule emergence within 5 days.',
    safetyNotes: 'Use clean chlorine-free water to prevent fungal mould contamination in Petri trays.',
    defaultReadings: [
      { label: 'Seeds Planted / Germinated', value: '20 planted / 18 sprouted' },
      { label: 'Germination Percentage', value: '90% (High Viability)' },
    ],
  },

  // COMPUTER STUDIES
  {
    subjectName: 'Computer Studies',
    classLevel: 'SS1–SS3',
    title: 'Logic Gates & Boolean Truth-Table Circuit Practical',
    summary:
      'Construct and verify AND, OR, NOT, NAND, and XOR digital logic gates interactively with binary A/B inputs and LED output.',
    durationMinutes: 12,
    simulationKey: 'computer_logic_gates',
    apparatus: [
      'Digital logic trainer / breadboard simulator',
      '5V DC supply & toggle input switches A, B',
      'Output indicator LEDs & connecting jumpers',
    ],
    steps: [
      {
        timestampSec: 0,
        heading: 'Wire Binary Inputs A & B (0 / 1)',
        detail: 'Connect toggle switches A and B to logic-high (1 = +5V) and logic-low (0 = 0V) rails.',
      },
      {
        timestampSec: 28,
        heading: 'Test AND, OR & XOR Outputs',
        detail: 'Cycle all 4 input states (00, 01, 10, 11) and verify output LED Q against Boolean expressions A·B, A+B, and A⊕B.',
      },
      {
        timestampSec: 56,
        heading: 'Verify NAND Universal Gate & NOT Inverter',
        detail: 'Confirm NAND outputs 0 only when both A=1 and B=1, and demonstrate tying inputs to form a NOT gate.',
      },
    ],
    expectedObservation: 'Measured output LED states match theoretical Boolean truth tables across all four binary combinations.',
    safetyNotes: 'Verify 5V supply polarity before powering IC chips to prevent overheating.',
    defaultReadings: [
      { label: 'AND Gate (A=1, B=1)', value: 'Q = 1 (HIGH)' },
      { label: 'XOR Gate (A=1, B=1)', value: 'Q = 0 (LOW)' },
      { label: 'NAND Gate (A=0, B=1)', value: 'Q = 1 (HIGH)' },
    ],
  },
  {
    subjectName: 'Computer Studies',
    classLevel: 'JSS2–SS3',
    title: 'PC Motherboard Architecture & Hardware Identification',
    summary:
      'Identify CPU socket, RAM DIMM slots, BIOS/CMOS battery, SATA ports, and Power Supply ATX connectors inside a desktop system unit.',
    durationMinutes: 11,
    simulationKey: 'computer_hardware',
    apparatus: [
      'Desktop system unit & anti-static wrist strap',
      'Phillips screwdriver',
      'DDR4 RAM module, SATA cable & CMOS CR2032 cell',
    ],
    steps: [
      {
        timestampSec: 0,
        heading: 'Discharge Static & Open Side Panel',
        detail: 'Unplug AC mains completely, ground hands on metal chassis or anti-static strap, and remove side cover.',
        caution: 'Never touch exposed components while plugged into mains power.',
      },
      {
        timestampSec: 32,
        heading: 'Locate CPU, RAM & Expansion Buses',
        detail: 'Inspect the central processor heatsink, keyed DDR RAM slots, PCIe expansion slot, and 24-pin ATX power connector.',
      },
      {
        timestampSec: 64,
        heading: 'Reseat RAM & Verify POST Boot',
        detail: 'Align notch on RAM stick, press latches firmly until they click shut, and check clean POST beep on power-on.',
      },
    ],
    expectedObservation: 'System boots cleanly showing full installed RAM capacity in BIOS/UEFI setup screen.',
    safetyNotes: 'Always disconnect power cord and press power button for 5 seconds to drain capacitors before handling hardware.',
    defaultReadings: [
      { label: 'ATX Power / RAM Identified', value: '24-pin ATX + Dual-Channel DDR4 DIMM' },
      { label: 'CMOS Battery Voltage', value: '3.05 V (Nominal)' },
    ],
  },
  {
    subjectName: 'Computer Studies',
    classLevel: 'SS1–SS3',
    title: 'Binary Conversion & Packet Routing / Network Topology Lab',
    summary:
      'Trace Star vs Bus LAN topologies, IPv4 octet binary conversion, and Ping latency across school computer lab nodes.',
    durationMinutes: 10,
    simulationKey: 'computer_network',
    apparatus: [
      '8-port Gigabit Switch & Cat6 RJ45 patch cables',
      '3 Workstation PCs & Router gateway',
      'Cable tester / Terminal command prompt',
    ],
    steps: [
      {
        timestampSec: 0,
        heading: 'Connect Star Topology via Central Switch',
        detail: 'Patch each workstation NIC into the central Ethernet switch with straight-through Cat6 cables until link LEDs illuminate.',
      },
      {
        timestampSec: 35,
        heading: 'Assign Static IPv4 Subnets (192.168.10.x)',
        detail: 'Configure 192.168.10.10, .11, .12 with subnet mask 255.255.255.0 and verify binary octet conversions.',
      },
      {
        timestampSec: 70,
        heading: 'Verify Connectivity & Packet Round-Trip',
        detail: 'Run ping tests between hosts; compare resilience when unplugging one node in Star vs Bus topology.',
      },
    ],
    expectedObservation: 'In Star topology, disconnecting one workstation leaves all remaining lab computers communicating normally.',
    safetyNotes: 'Avoid sharp bends in Cat6 patch cables and label switch ports neatly.',
    defaultReadings: [
      { label: '192.168.10.10 in Binary', value: '11000000.10101000.00001010.00001010' },
      { label: 'LAN Ping Latency', value: '< 1 ms (0% packet loss)' },
    ],
  },
];

export interface MicroscopePresetSpecimen {
  id: string;
  name: string;
  scientificName: string;
  sampleType: 'Biology' | 'Agriculture' | 'Chemistry' | 'Water Sample' | 'Tissue';
  recommendedMag: '40x' | '100x' | '400x' | '1000x';
  recommendedFilter: 'brightfield' | 'darkfield' | 'phase' | 'iodine' | 'methylene' | 'gram' | 'fluorescence';
  scaleUmAt100x: number;
  notes: string;
}

export const MICROSCOPE_SPECIMEN_PRESETS: MicroscopePresetSpecimen[] = [
  {
    id: 'amoeba',
    name: 'Amoeba proteus',
    scientificName: 'Sarcodina · Freshwater Pond',
    sampleType: 'Water Sample',
    recommendedMag: '400x',
    recommendedFilter: 'phase',
    scaleUmAt100x: 120,
    notes: 'Single-celled protozoan exhibiting flowing pseudopodia, contractile vacuole, and granular endoplasm.',
  },
  {
    id: 'paramecium',
    name: 'Paramecium caudatum',
    scientificName: 'Ciliophora · Hay Infusion',
    sampleType: 'Water Sample',
    recommendedMag: '400x',
    recommendedFilter: 'darkfield',
    scaleUmAt100x: 100,
    notes: 'Slipper-shaped ciliate swimming smoothly with visible oral groove, macronucleus, and star-shaped contractile vacuoles.',
  },
  {
    id: 'spirogyra',
    name: 'Spirogyra Filament',
    scientificName: 'Chlorophyta · Green Algae',
    sampleType: 'Biology',
    recommendedMag: '100x',
    recommendedFilter: 'brightfield',
    scaleUmAt100x: 150,
    notes: 'Unbranched filamentous green alga showing distinct helical ribbon-like chloroplasts and pyrenoids.',
  },
  {
    id: 'onion_epidermis',
    name: 'Onion Epidermal Cells',
    scientificName: 'Allium cepa · Plant Tissue',
    sampleType: 'Tissue',
    recommendedMag: '400x',
    recommendedFilter: 'iodine',
    scaleUmAt100x: 140,
    notes: 'Brick-like polygonal plant cells with crisp cellulose walls, central vacuole, and iodine-stained nuclei.',
  },
  {
    id: 'blood_smear',
    name: 'Human Blood Smear (RBC & WBC)',
    scientificName: 'Erythrocytes & Leukocytes',
    sampleType: 'Tissue',
    recommendedMag: '1000x',
    recommendedFilter: 'gram',
    scaleUmAt100x: 50,
    notes: 'Biconcave anucleate red blood cells (~7.5 µm) surrounding larger lobed-nucleus white blood cells.',
  },
  {
    id: 'soil_microbes',
    name: 'Soil Nematode & Rhizobium Flora',
    scientificName: 'Agricultural Soil Extract',
    sampleType: 'Agriculture',
    recommendedMag: '400x',
    recommendedFilter: 'methylene',
    scaleUmAt100x: 110,
    notes: 'Microscopic soil roundworm, fungal hyphae, and mineral silt grains observed in fertile loamy extract.',
  },
];
