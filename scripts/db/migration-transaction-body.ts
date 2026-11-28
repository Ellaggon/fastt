/** The runner owns the transaction and ledger; file wrappers must not commit it early. */
export function migrationTransactionBody(statements: string[]): string[] {
	const begin = /^BEGIN(?:\s+(?:WORK|TRANSACTION))?$/i
	const commit = /^COMMIT(?:\s+WORK)?$/i
	const normalized = statements.map((statement) => statement.trim())
	const wrapped = begin.test(normalized[0] ?? "") || commit.test(normalized.at(-1) ?? "")
	if (wrapped && !(begin.test(normalized[0] ?? "") && commit.test(normalized.at(-1) ?? "")))
		throw new Error("Migration requires a matching outer BEGIN/COMMIT pair.")
	const body = wrapped ? normalized.slice(1, -1) : normalized
	if (body.some((statement) => /^(?:BEGIN|COMMIT|ROLLBACK|START\s+TRANSACTION)\b/i.test(statement)))
		throw new Error("Migration cannot control the runner transaction.")
	return body
}
