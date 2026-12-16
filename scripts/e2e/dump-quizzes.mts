// Prints every quiz (with answers) as JSON, for the quiz-tracking browser test to drive the right answers.
import { ALL_QUIZZES } from "../../src/lib/learn/curriculum.ts";
process.stdout.write(JSON.stringify(ALL_QUIZZES));
