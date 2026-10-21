-- AlterTable
ALTER TABLE "Transaction" ADD COLUMN     "loanSourceId" TEXT;

-- AlterTable
ALTER TABLE "BudgetLine" ADD COLUMN     "loanAccountId" TEXT,
ADD COLUMN     "loanLinkedFrom" TIMESTAMP(3);

-- CreateIndex
CREATE UNIQUE INDEX "Transaction_loanSourceId_key" ON "Transaction"("loanSourceId");

-- AddForeignKey
ALTER TABLE "Transaction" ADD CONSTRAINT "Transaction_loanSourceId_fkey" FOREIGN KEY ("loanSourceId") REFERENCES "Transaction"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BudgetLine" ADD CONSTRAINT "BudgetLine_loanAccountId_fkey" FOREIGN KEY ("loanAccountId") REFERENCES "Account"("id") ON DELETE SET NULL ON UPDATE CASCADE;

