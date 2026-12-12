
const pool = require("./config/db");

async function testConnection() {
    try {
        const result = await pool.query(`
            SELECT
                current_database() AS database_name,
                current_user AS connected_user,
                NOW() AS current_time
        `);

        console.log("================================");
        console.log("OFFICEFLOW DATABASE CONNECTED!");
        console.log("================================");

        console.log("Database:", result.rows[0].database_name);
        console.log("User:", result.rows[0].connected_user);
        console.log("Time:", result.rows[0].current_time);

    } catch (error) {
        console.error("DATABASE CONNECTION FAILED!");
        console.error(error.message);

    } finally {
        await pool.end();
    }
}

testConnection();
