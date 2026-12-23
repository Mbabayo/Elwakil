import { eq } from 'drizzle-orm';
import { db } from '../db/index.ts';
import { academicSessions, classes, schools } from '../db/schema.ts';

const NIGERIAN_CLASSES = [
  { name: 'JSS1', levelGroup: 'JSS', sortOrder: 1, description: 'Junior Secondary School 1' },
  { name: 'JSS2', levelGroup: 'JSS', sortOrder: 2, description: 'Junior Secondary School 2' },
  { name: 'JSS3', levelGroup: 'JSS', sortOrder: 3, description: 'Junior Secondary School 3 (BECE)' },
  { name: 'SS1', levelGroup: 'SSS', sortOrder: 4, description: 'Senior Secondary School 1' },
  { name: 'SS2', levelGroup: 'SSS', sortOrder: 5, description: 'Senior Secondary School 2' },
  { name: 'SS3', levelGroup: 'SSS', sortOrder: 6, description: 'Senior Secondary School 3 (WAEC/NECO)' },
];

const inFlightSeeds = new Map<number, Promise<void>>();

export async function ensureSchoolCoreStructure(schoolId: number, currentSessionName = '2025/2026') {
  const existingPromise = inFlightSeeds.get(schoolId);
  if (existingPromise) {
    await existingPromise;
    return;
  }

  const promise = (async () => {
    const [[school], existingClasses] = await Promise.all([
      db.select({ id: schools.id, smsProfile: schools.smsProfile }).from(schools).where(eq(schools.id, schoolId)).limit(1),
      db.select({ id: classes.id, name: classes.name }).from(classes).where(eq(classes.schoolId, schoolId)),
    ]);

    const alreadySeeded = Boolean(school?.smsProfile?.coreSeeded);

    if (!alreadySeeded) {
      if (existingClasses.length === 0) {
        await db.insert(classes).values(
          NIGERIAN_CLASSES.map((c) => ({
            schoolId,
            name: c.name,
            levelGroup: c.levelGroup,
            sortOrder: c.sortOrder,
            armCount: 1,
            description: c.description,
          })),
        );
      }
      if (school) {
        await db
          .update(schools)
          .set({
            smsProfile: {
              ...(school.smsProfile || {}),
              coreSeeded: true,
            },
          })
          .where(eq(schools.id, schoolId));
      }
    }

    const existingSessions = await db
      .select({ id: academicSessions.id })
      .from(academicSessions)
      .where(eq(academicSessions.schoolId, schoolId));

    if (existingSessions.length === 0) {
      await db.insert(academicSessions).values({
        schoolId,
        name: currentSessionName,
        isCurrent: true,
      });
    }
  })().finally(() => {
    inFlightSeeds.delete(schoolId);
  });

  inFlightSeeds.set(schoolId, promise);
  await promise;
}
