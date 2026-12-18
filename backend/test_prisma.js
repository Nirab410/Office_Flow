const prisma = require('./prismaClient');

async function testDatabase() {
    try {
        console.log("Testing OfficeFlow Database...\n");

        // Test 1: Get all roles
        const roles = await prisma.roles.findMany();

        console.log("ROLES:");
        console.log(roles);

        // Test 2: Get all departments
        const departments = await prisma.departments.findMany();

        console.log("\nDEPARTMENTS:");
        console.log(departments);

        // Test 3: Get all employees
        const employees = await prisma.employees.findMany();

        console.log("\nEMPLOYEES:");
        console.log(employees);

        console.log("\nPRISMA CONNECTION SUCCESSFUL!");

    } catch (error) {
        console.error("DATABASE ERROR:", error);
    } finally {
        await prisma.$disconnect();
    }
}

testDatabase();