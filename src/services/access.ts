import type { DbClient } from './prisma.js';
import type { AuthenticatedUser } from '../types/express.d.js';
import { AppError } from '../utils/app-error.js';

export function isAdmin(user?: AuthenticatedUser): boolean {
  return Boolean(user?.roles.includes('ADMIN'));
}

export function isInstructor(user?: AuthenticatedUser): boolean {
  return Boolean(user?.roles.includes('INSTRUCTOR'));
}

export async function isAssignedInstructor(
  db: DbClient,
  courseId: string,
  user?: AuthenticatedUser,
): Promise<boolean> {
  if (!user || !user.instructorProfileId) return false;
  const assignment = await db.courseInstructor.findUnique({
    where: {
      courseId_instructorId: {
        courseId,
        instructorId: user.instructorProfileId,
      },
    },
    select: { courseId: true },
  });
  return Boolean(assignment);
}

export async function canManageCourse(
  db: DbClient,
  courseId: string,
  user?: AuthenticatedUser,
): Promise<boolean> {
  if (!user) return false;
  if (isAdmin(user)) return true;
  if (!isInstructor(user)) return false;
  return isAssignedInstructor(db, courseId, user);
}

export async function assertCanManageCourse(
  db: DbClient,
  courseId: string,
  user?: AuthenticatedUser,
): Promise<void> {
  if (!user) {
    throw new AppError(401, 'AUTHENTICATION_REQUIRED', 'Authentication required');
  }
  const exists = await db.course.findUnique({ where: { id: courseId }, select: { id: true } });
  if (!exists) {
    throw new AppError(404, 'COURSE_NOT_FOUND', 'Course not found');
  }
  const allowed = await canManageCourse(db, courseId, user);
  if (!allowed) {
    throw new AppError(403, 'FORBIDDEN', 'You do not have permission to manage this course');
  }
}

export async function isEnrolledInCourse(
  db: DbClient,
  courseId: string,
  userId?: string,
): Promise<boolean> {
  if (!userId) return false;
  const enrollment = await db.enrollment.findUnique({
    where: {
      userId_courseId: { userId, courseId },
    },
    select: { status: true },
  });
  return enrollment !== null && (enrollment.status === 'ACTIVE' || enrollment.status === 'COMPLETED');
}

export async function assertCourseContentAccess(
  db: DbClient,
  courseId: string,
  user?: AuthenticatedUser,
): Promise<{ isManager: boolean; isEnrolled: boolean }> {
  if (!user) {
    throw new AppError(401, 'AUTHENTICATION_REQUIRED', 'Authentication required');
  }
  const isManager = await canManageCourse(db, courseId, user);
  if (isManager) return { isManager: true, isEnrolled: false };

  const enrolled = await isEnrolledInCourse(db, courseId, user.id);
  if (!enrolled) {
    throw new AppError(403, 'COURSE_ACCESS_DENIED', 'You are not enrolled in this course');
  }
  return { isManager: false, isEnrolled: true };
}
