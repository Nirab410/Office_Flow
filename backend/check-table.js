
const pool = require("./config/db");

async function checkTables() {
    try {
        const result = await pool.query(`
            SELECT table_name
            FROM information_schema.tables
            WHERE table_schema = 'public'
            AND table_type = 'BASE TABLE'
            ORDER BY table_name;
        `);

        console.log("OFFICEFLOW TABLES:");

        result.rows.forEach((table, index) => {
            console.log(`${index + 1}. ${table.table_name}`);
        });

        console.log(`\nTotal tables: ${result.rowCount}`);

    } catch (error) {
        console.error("Error:", error.message);

    } finally {
        await pool.end();
    }
}

checkTables();

