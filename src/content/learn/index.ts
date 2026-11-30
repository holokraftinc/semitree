/**
 * Index of the learning content. To add a lesson or quiz: put its JSON file in
 * lessons/ or quizzes/ and add one import line here (a test checks none is missing).
 */
import lAnatomyOfAWafer from "./lessons/anatomy-of-a-wafer.json";
import lChipBusinessModels from "./lessons/chip-business-models.json";
import lFinfet from "./lessons/finfet.json";
import lGateAllAround from "./lessons/gate-all-around.json";
import lHowAProcessorRunsAnInstruction from "./lessons/how-a-processor-runs-an-instruction.json";
import lInsideAChip from "./lessons/inside-a-chip.json";
import lLogicGatesFromTransistors from "./lessons/logic-gates-from-transistors.json";
import lMemoryWall from "./lessons/memory-wall.json";
import lSemiconductorMaterialsCompared from "./lessons/semiconductor-materials-compared.json";
import lSemiconductorValueChain from "./lessons/semiconductor-value-chain.json";
import lTransistorAsASwitch from "./lessons/transistor-as-a-switch.json";
import lWhatMakesAnAiChip from "./lessons/what-makes-an-ai-chip.json";
import qAiChipsSample from "./quizzes/ai-chips-sample.json";
import qChipArchitectureSample from "./quizzes/chip-architecture-sample.json";
import qFundamentalsSample from "./quizzes/fundamentals-sample.json";
import qManufacturingSample from "./quizzes/manufacturing-sample.json";
import qMaterialsSample from "./quizzes/materials-sample.json";
import qPackagingSample from "./quizzes/packaging-sample.json";
import qSupplyChainSample from "./quizzes/supply-chain-sample.json";
import qTestingSample from "./quizzes/testing-sample.json";
import qTransistorsSample from "./quizzes/transistors-sample.json";
import qVlsiDesignSample from "./quizzes/vlsi-design-sample.json";
import categories from "./categories.json";
import glossary from "./glossary.json";
import references from "./references.json";
import lessonExtras from "./lesson-extras.json";

export const LESSON_FILES: unknown[] = [lAnatomyOfAWafer, lChipBusinessModels, lFinfet, lGateAllAround, lHowAProcessorRunsAnInstruction, lInsideAChip, lLogicGatesFromTransistors, lMemoryWall, lSemiconductorMaterialsCompared, lSemiconductorValueChain, lTransistorAsASwitch, lWhatMakesAnAiChip];
export const QUIZ_FILES: unknown[] = [qAiChipsSample, qChipArchitectureSample, qFundamentalsSample, qManufacturingSample, qMaterialsSample, qPackagingSample, qSupplyChainSample, qTestingSample, qTransistorsSample, qVlsiDesignSample];
export const CATEGORY_FILE: unknown = categories;
export const GLOSSARY_FILE: unknown = glossary;
export const REFERENCE_FILE: unknown = references;
export const EXTRAS_FILE: unknown = lessonExtras;
