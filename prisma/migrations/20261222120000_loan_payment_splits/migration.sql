-- DropIndex
DROP INDEX "Transaction_loanSourceId_key";

-- CreateTable
CREATE TABLE "BudgetLineSplit" (
    "budgetLineId" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "amount" BIGINT NOT NULL,

    CONSTRAINT "BudgetLineSplit_pkey" PRIMARY KEY ("budgetLineId","accountId")
);

-- CreateIndex
CREATE INDEX "Transaction_loanSourceId_idx" ON "Transaction"("loanSourceId");

-- AddForeignKey
ALTER TABLE "BudgetLineSplit" ADD CONSTRAINT "BudgetLineSplit_budgetLineId_fkey" FOREIGN KEY ("budgetLineId") REFERENCES "BudgetLine"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BudgetLineSplit" ADD CONSTRAINT "BudgetLineSplit_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE CASCADE ON UPDATE CASCADE;
