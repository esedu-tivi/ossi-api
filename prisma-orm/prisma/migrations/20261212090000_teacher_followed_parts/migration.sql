-- CreateTable
CREATE TABLE "_QualificationUnitPartToTeacher" (
    "A" INTEGER NOT NULL,
    "B" INTEGER NOT NULL,

    CONSTRAINT "_QualificationUnitPartToTeacher_AB_pkey" PRIMARY KEY ("A","B")
);

-- CreateIndex
CREATE INDEX "_QualificationUnitPartToTeacher_B_index" ON "_QualificationUnitPartToTeacher"("B");

-- AddForeignKey
ALTER TABLE "_QualificationUnitPartToTeacher" ADD CONSTRAINT "_QualificationUnitPartToTeacher_A_fkey" FOREIGN KEY ("A") REFERENCES "qualification_unit_parts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "_QualificationUnitPartToTeacher" ADD CONSTRAINT "_QualificationUnitPartToTeacher_B_fkey" FOREIGN KEY ("B") REFERENCES "teachers"("user_id") ON DELETE CASCADE ON UPDATE CASCADE;

