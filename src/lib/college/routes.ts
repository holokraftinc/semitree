/** The pages of the academic platform. Ids travel in the query: the site is a static export, so there are no dynamic routes. */
export const COLLEGE = {
  /** A person's colleges, invitations, applications and notifications. */
  home: "/college/",
  register: "/college/register/",
  application: "/college/application/",
  /** An invitation link (#t=<secret>). The one college page that says something before signing in. */
  invitation: "/college/invitation/",
  manage: "/college/manage/",
  /** Approving colleges: for Semitree administrators. */
  review: "/college/review/",
  /** The courses a person teaches, and the ones they study. */
  courses: "/college/courses/",
  newCourse: "/college/courses/new/",
  course: "/college/course/",
  /** One assignment: for a student to work on, for a teacher to review (&view=submissions, &student=<enrolment>). */
  assignment: "/college/assignment/",
  /** Writing one (?course=<course>) or changing it (?id=<assignment>). */
  assignmentForm: "/college/assignment/edit/",
  /** One quiz: for a student to take (&attempt=<attempt> for its result), for a teacher with its results (&view=…, &attempt=…). */
  quiz: "/college/quiz/",
  /** Building one (?course=<course>) or changing it (?id=<quiz>). */
  quizForm: "/college/quiz/edit/",
  /** One examination, as a quiz: for a student to take, for a teacher to watch, mark and release. */
  exam: "/college/exam/",
  /** Building one (?course=<course>) or changing it (?id=<examination>). */
  examForm: "/college/exam/edit/",
  /** A question of a bank: ?course=<course>&id=<question>, or &bank=<bank> for a new one. */
  question: "/college/question/",
  /** A student's own marks in all courses. */
  performance: "/college/performance/",
  /** Joining a course with a code (#c=<code>). */
  join: "/college/join/",
} as const;

export const manageHref = (institution: string, tab?: string) => `${COLLEGE.manage}?id=${encodeURIComponent(institution)}${tab ? `&tab=${tab}` : ""}`;
export const applicationHref = (institution: string) => `${COLLEGE.application}?id=${encodeURIComponent(institution)}`;
/** The link an invited person opens. In the fragment, so it is never sent to a server or to analytics by the browser. */
export const invitationLink = (origin: string, token: string) => `${origin}${COLLEGE.invitation}#t=${token}`;
export const courseHref = (course: string, tab?: string) => `${COLLEGE.course}?id=${encodeURIComponent(course)}${tab ? `&tab=${tab}` : ""}`;
export const newCourseHref = (institution?: string) => `${COLLEGE.newCourse}${institution ? `?college=${encodeURIComponent(institution)}` : ""}`;
export const assignmentHref = (assignment: string, view?: string) => `${COLLEGE.assignment}?id=${encodeURIComponent(assignment)}${view ? `&view=${view}` : ""}`;
export const newAssignmentHref = (course: string) => `${COLLEGE.assignmentForm}?course=${encodeURIComponent(course)}`;
export const editAssignmentHref = (assignment: string) => `${COLLEGE.assignmentForm}?id=${encodeURIComponent(assignment)}`;
export const quizHref = (quiz: string, v: { view?: string; attempt?: string } = {}) => `${COLLEGE.quiz}?id=${encodeURIComponent(quiz)}${v.view ? `&view=${v.view}` : ""}${v.attempt ? `&attempt=${encodeURIComponent(v.attempt)}` : ""}`;
export const newQuizHref = (course: string) => `${COLLEGE.quizForm}?course=${encodeURIComponent(course)}`;
export const editQuizHref = (quiz: string) => `${COLLEGE.quizForm}?id=${encodeURIComponent(quiz)}`;
export const examHref = (exam: string, v: { view?: string; attempt?: string } = {}) => quizHref(exam, v).replace(COLLEGE.quiz, COLLEGE.exam);
export const newExamHref = (course: string) => `${COLLEGE.examForm}?course=${encodeURIComponent(course)}`;
export const editExamHref = (exam: string) => `${COLLEGE.examForm}?id=${encodeURIComponent(exam)}`;
/** A new coding task in a section of an examination. An existing one opens as an assignment does. */
export const newTaskHref = (exam: string, part: string) => `${COLLEGE.assignmentForm}?exam=${encodeURIComponent(exam)}&part=${encodeURIComponent(part)}`;
export const questionHref = (course: string, v: { id?: string; bank?: string }) => `${COLLEGE.question}?course=${encodeURIComponent(course)}${v.id ? `&id=${encodeURIComponent(v.id)}` : ""}${v.bank ? `&bank=${encodeURIComponent(v.bank)}` : ""}`;
export const joinLink = (origin: string, code: string) => `${origin}${COLLEGE.join}#c=${code}`;
