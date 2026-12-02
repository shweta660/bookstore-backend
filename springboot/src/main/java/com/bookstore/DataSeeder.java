package com.bookstore;

import java.util.List;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.ApplicationArguments;
import org.springframework.boot.ApplicationRunner;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.stereotype.Component;

/** Seeds the demo catalogue and the admin account. Safe to run on every start. */
@Component
public class DataSeeder implements ApplicationRunner {
    // isbn, title, author, category, brand, description, price_cents, stock, delivery_days
    private static final List<Object[]> BOOKS = List.of(
        new Object[] {"9780743273565", "The Great Gatsby", "F. Scott Fitzgerald", "Fiction", "Scribner", "A portrait of the Jazz Age.", 1099, 25, 2},
        new Object[] {"9780061120084", "To Kill a Mockingbird", "Harper Lee", "Fiction", "Harper Perennial", "Justice and race in the American South.", 1299, 30, 3},
        new Object[] {"9780451524935", "1984", "George Orwell", "Fiction", "Signet Classics", "A dystopia of surveillance and doublethink.", 999, 40, 2},
        new Object[] {"9780141439518", "Pride and Prejudice", "Jane Austen", "Fiction", "Penguin Classics", "Manners, marriage and misjudgment in Regency England.", 899, 35, 4},
        new Object[] {"9780132350884", "Clean Code", "Robert C. Martin", "Technology", "Pearson", "A handbook of agile software craftsmanship.", 4499, 15, 3},
        new Object[] {"9781492052203", "Fluent Python", "Luciano Ramalho", "Technology", "O'Reilly", "Clear, concise, effective Python programming.", 5499, 10, 5},
        new Object[] {"9780135957059", "The Pragmatic Programmer", "David Thomas", "Technology", "Addison-Wesley", "Your journey to mastery in software development.", 4999, 12, 3},
        new Object[] {"9781449373320", "Designing Data-Intensive Applications", "Martin Kleppmann", "Technology", "O'Reilly", "The big ideas behind reliable, scalable systems.", 5999, 8, 4},
        new Object[] {"9780062316097", "Sapiens", "Yuval Noah Harari", "History", "Harper", "A brief history of humankind.", 1799, 20, 3},
        new Object[] {"9780375726262", "Guns, Germs, and Steel", "Jared Diamond", "History", "W. W. Norton", "The fates of human societies.", 1599, 12, 4},
        new Object[] {"9780062397348", "A People's History of the United States", "Howard Zinn", "History", "Harper Perennial", "American history from the bottom up.", 1699, 14, 3},
        new Object[] {"9780441013593", "Dune", "Frank Herbert", "Science Fiction", "Ace", "Epic of politics and spice on Arrakis.", 1499, 18, 3},
        new Object[] {"9780553293357", "Foundation", "Isaac Asimov", "Science Fiction", "Bantam Spectra", "The fall and rebirth of a galactic empire.", 1199, 22, 2},
        new Object[] {"9780441569595", "Neuromancer", "William Gibson", "Science Fiction", "Ace", "The novel that defined cyberpunk.", 1399, 16, 3},
        new Object[] {"9780441478125", "The Left Hand of Darkness", "Ursula K. Le Guin", "Science Fiction", "Ace", "An envoy on a world without fixed gender.", 1299, 9, 5});

    private final JdbcTemplate jdbc;
    private final String adminEmail;
    private final String adminPassword;

    public DataSeeder(JdbcTemplate jdbc,
                      @Value("${app.admin.email}") String adminEmail,
                      @Value("${app.admin.password}") String adminPassword) {
        this.jdbc = jdbc;
        this.adminEmail = adminEmail;
        this.adminPassword = adminPassword;
    }

    @Override
    public void run(ApplicationArguments args) {
        seed();
    }

    public void seed() {
        for (Object[] b : BOOKS) {
            jdbc.update("""
                INSERT INTO books (isbn, title, author, category, brand, description, price_cents, stock, delivery_days)
                VALUES (?,?,?,?,?,?,?,?,?) ON CONFLICT (isbn) DO NOTHING""", b);
        }
        jdbc.update("INSERT INTO users (email, name, password_hash, role) VALUES (?, 'Admin', ?, 'admin') ON CONFLICT (email) DO NOTHING",
                adminEmail, new BCryptPasswordEncoder(10).encode(adminPassword));
    }
}
