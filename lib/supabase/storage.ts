/**
 * Storage constants (PRD 5.6): the private meal-photos bucket. Objects are
 * uploaded by the browser client at {user_id}/{uuid}.jpg and only ever shown
 * through short-lived signed URLs.
 */
export const MEAL_PHOTOS_BUCKET = "meal-photos";
