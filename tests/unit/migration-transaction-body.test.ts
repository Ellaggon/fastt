import { expect, it } from "vitest"
import { migrationTransactionBody } from "../../scripts/db/migration-transaction-body"
it("leaves the runner in charge of wrapped migration and ledger atomicity", () => {
	expect(migrationTransactionBody(["BEGIN", "CREATE TABLE synthetic (id text)", "COMMIT"])).toEqual(["CREATE TABLE synthetic (id text)"])
})
it("preserves SQL function bodies and plain migrations", () => {
	const statement = "CREATE FUNCTION synthetic() RETURNS void LANGUAGE plpgsql AS $$ BEGIN RETURN; END $$"
	expect(migrationTransactionBody([statement])).toEqual([statement])
})
it.each([["BEGIN", "SELECT 1"], ["SELECT 1", "COMMIT"], ["BEGIN", "SELECT 1", "COMMIT", "SELECT 2", "COMMIT"], ["ROLLBACK"]])("rejects unmatched or internal controls %j", (...statements) => {
	expect(() => migrationTransactionBody(statements)).toThrow()
})
