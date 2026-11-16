-- AlterTable
ALTER TABLE "BudgetLine" ADD COLUMN     "billMatch" TEXT,
ADD COLUMN     "dueDate" DATE;

-- CreateTable
CREATE TABLE "BillMark" (
    "id" TEXT NOT NULL,
    "budgetLineId" TEXT NOT NULL,
    "dueDate" DATE NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "BillMark_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "BillMark_budgetLineId_dueDate_key" ON "BillMark"("budgetLineId", "dueDate");

-- AddForeignKey
ALTER TABLE "BillMark" ADD CONSTRAINT "BillMark_budgetLineId_fkey" FOREIGN KEY ("budgetLineId") REFERENCES "BudgetLine"("id") ON DELETE CASCADE ON UPDATE CASCADE;
