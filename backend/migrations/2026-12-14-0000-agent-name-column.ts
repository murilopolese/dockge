import { Knex } from "knex";

/**
 * Add the `name` column to the agent table for existing databases.
 * The column was added to the original agent-table migration after it had
 * already been applied on existing instances, so those databases never
 * received it. Fresh databases already have it from the table creation.
 */
export async function up(knex: Knex): Promise<void> {
    const hasName = await knex.schema.hasColumn("agent", "name");

    if (!hasName) {
        await knex.schema.alterTable("agent", (table) => {
            table.string("name", 255);
        });
    }
}

export async function down(knex: Knex): Promise<void> {
    const hasName = await knex.schema.hasColumn("agent", "name");

    if (hasName) {
        await knex.schema.alterTable("agent", (table) => {
            table.dropColumn("name");
        });
    }
}
