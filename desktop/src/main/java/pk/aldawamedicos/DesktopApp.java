package pk.aldawamedicos;

import javafx.application.Application;
import javafx.application.Platform;
import javafx.geometry.Insets;
import javafx.geometry.Pos;
import javafx.scene.Scene;
import javafx.scene.control.*;
import javafx.scene.layout.*;
import javafx.scene.paint.Color;
import javafx.scene.text.Font;
import javafx.stage.Stage;

import java.io.File;
import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.Statement;

/**
 * Native JavaFX desktop shell. No browser and no local HTTP server.
 * Designed to compile against Java 8 / JavaFX 8 for Windows 7 SP1.
 */
public class DesktopApp extends Application {
    private static final String APP_NAME = "AL-DAWA MEDICOS";
    private Stage stage;
    private BorderPane root;
    private Label pageTitle;
    private Connection db;

    @Override public void start(Stage primaryStage) {
        stage = primaryStage;
        try {
            openDatabase();
            showLogin();
        } catch (Exception ex) {
            error("Database startup failed", ex.getMessage());
        }
    }

    private void openDatabase() throws Exception {
        Class.forName("org.sqlite.JDBC");
        File base = new File(System.getenv("APPDATA"), "AlDawaMedicos");
        if (!base.exists() && !base.mkdirs()) throw new Exception("Cannot create " + base);
        File file = new File(base, "al_dawa_medicos_desktop.db");
        db = DriverManager.getConnection("jdbc:sqlite:" + file.getAbsolutePath());
        try (Statement s = db.createStatement()) {
            s.execute("PRAGMA foreign_keys=ON");
            s.execute("CREATE TABLE IF NOT EXISTS desktop_users (id INTEGER PRIMARY KEY, username TEXT UNIQUE NOT NULL, password TEXT NOT NULL, role TEXT NOT NULL)");
            s.execute("INSERT OR IGNORE INTO desktop_users(username,password,role) VALUES('admin','admin123','Administrator')");
            s.execute("INSERT OR IGNORE INTO desktop_users(username,password,role) VALUES('cashier','cashier123','Cashier')");
            s.execute("CREATE TABLE IF NOT EXISTS desktop_medicines (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, barcode TEXT DEFAULT '', tablet_price REAL DEFAULT 0, strip_price REAL DEFAULT 0, box_price REAL DEFAULT 0, strip_to_tablet INTEGER DEFAULT 10, box_to_strip INTEGER DEFAULT 10, stock_tablets INTEGER DEFAULT 0)");
        }
    }

    private void showLogin() {
        VBox card = new VBox(14);
        card.setAlignment(Pos.CENTER);
        card.setPadding(new Insets(34));
        card.setMaxWidth(390);
        card.setStyle("-fx-background-color:white;-fx-background-radius:14;-fx-effect:dropshadow(gaussian,rgba(20,40,60,.13),24,0,0,5);");
        Label brand = new Label(APP_NAME);
        brand.setFont(Font.font("Arial", 25)); brand.setTextFill(Color.web("#123b36"));
        Label subtitle = new Label("PHARMACY MANAGEMENT SYSTEM");
        subtitle.setStyle("-fx-text-fill:#71817e;-fx-font-size:11px;-fx-font-weight:bold;");
        TextField user = new TextField("admin"); user.setPromptText("Username"); user.setPrefHeight(42);
        PasswordField pass = new PasswordField(); pass.setPromptText("Password"); pass.setText("admin123"); pass.setPrefHeight(42);
        Label message = new Label("Offline desktop edition");
        Button login = new Button("SIGN IN");
        login.setMaxWidth(Double.MAX_VALUE); login.setPrefHeight(44);
        login.setStyle("-fx-background-color:#147d68;-fx-text-fill:white;-fx-font-weight:bold;-fx-background-radius:7;");
        Runnable authenticate = () -> {
            try (java.sql.PreparedStatement p = db.prepareStatement("SELECT role FROM desktop_users WHERE username=? AND password=?")) {
                p.setString(1,user.getText().trim()); p.setString(2,pass.getText());
                try (java.sql.ResultSet rs = p.executeQuery()) {
                    if (rs.next()) showMain(user.getText().trim(), rs.getString(1));
                    else message.setText("Incorrect username or password");
                }
            } catch (Exception ex) { message.setText(ex.getMessage()); }
        };
        login.setOnAction(e -> authenticate.run());
        pass.setOnAction(e -> authenticate.run());
        card.getChildren().addAll(brand,subtitle,user,pass,login,message);
        StackPane wrap = new StackPane(card);
        wrap.setPadding(new Insets(24));
        wrap.setStyle("-fx-background-color:#eef3f2;");
        stage.setTitle(APP_NAME + " — Sign in");
        stage.setMinWidth(900); stage.setMinHeight(620);
        stage.setScene(new Scene(wrap, 1280, 800));
        stage.show();
        user.requestFocus();
    }

    private void showMain(String username, String role) {
        root = new BorderPane();
        root.setStyle("-fx-background-color:#f3f6f5;");
        VBox sidebar = new VBox(7);
        sidebar.setPadding(new Insets(22,14,18,14));
        sidebar.setPrefWidth(220);
        sidebar.setStyle("-fx-background-color:#123b36;");
        Label logo = new Label("AL-DAWA\nMEDICOS");
        logo.setTextFill(Color.WHITE); logo.setFont(Font.font("Arial",22)); logo.setPadding(new Insets(4,8,20,8));
        sidebar.getChildren().add(logo);
        String[] pages = {"Dashboard","Point of Sale","Medicines & Stock","Purchases","Customers","Suppliers","Sales & Returns","Accounts & Cash","Reports","Settings"};
        for (String page : pages) {
            Button b = new Button(page);
            b.setMaxWidth(Double.MAX_VALUE); b.setAlignment(Pos.CENTER_LEFT);
            b.setPrefHeight(42);
            b.setStyle("-fx-background-color:transparent;-fx-text-fill:#e8f2ef;-fx-font-size:14px;-fx-padding:0 12 0 12;");
            b.setOnAction(e -> showPage(page));
            b.setOnKeyPressed(e -> { if (e.getCode().toString().equals("ENTER")) showPage(page); });
            sidebar.getChildren().add(b);
        }
        Region spacer = new Region(); VBox.setVgrow(spacer,Priority.ALWAYS);
        Label who = new Label(username + "  •  " + role); who.setTextFill(Color.web("#c5d9d4"));
        Button logout = new Button("Sign out"); logout.setOnAction(e -> showLogin());
        sidebar.getChildren().addAll(spacer,who,logout);
        root.setLeft(sidebar);

        VBox content = new VBox(18); content.setPadding(new Insets(26));
        HBox top = new HBox(); top.setAlignment(Pos.CENTER_LEFT);
        pageTitle = new Label("Dashboard"); pageTitle.setFont(Font.font("Arial",26)); pageTitle.setTextFill(Color.web("#173c36"));
        Region push = new Region(); HBox.setHgrow(push,Priority.ALWAYS);
        Label status = new Label("OFFLINE  •  LOCAL DATABASE"); status.setStyle("-fx-text-fill:#147d68;-fx-font-weight:bold;");
        top.getChildren().addAll(pageTitle,push,status);
        content.getChildren().addAll(top, new Separator());
        root.setCenter(content);
        showPage("Dashboard");
        stage.setTitle(APP_NAME + " — Desktop ERP");
        stage.setScene(new Scene(root,1280,800));
        stage.setMinWidth(1100); stage.setMinHeight(700);
        stage.show();
    }

    private void showPage(String page) {
        if (root == null) return;
        pageTitle.setText(page);
        VBox body = new VBox(14); body.setPadding(new Insets(24,4,4,4));
        if ("Dashboard".equals(page)) {
            Label welcome = new Label("Welcome to Al-Dawa Medicos");
            welcome.setFont(Font.font("Arial",22));
            Label info = new Label("Native Windows desktop window • Works locally • No browser or web server");
            info.setStyle("-fx-text-fill:#61736f;-fx-font-size:14px;");
            HBox tiles = new HBox(14,
                tile("POINT OF SALE","Ready for POS module"),
                tile("MEDICINES","Local catalogue foundation"),
                tile("DATABASE","SQLite • Offline"));
            body.getChildren().addAll(welcome,info,tiles);
        } else if ("Medicines & Stock".equals(page)) {
            body.getChildren().add(medicinePanel());
        } else if ("Point of Sale".equals(page)) {
            body.getChildren().addAll(new Label("Point of Sale"), new Label("The POS transaction workflow is the next porting milestone."));
        } else {
            body.getChildren().addAll(new Label(page), new Label("This module is listed in the desktop navigation. Its full business workflow is not yet ported."));
        }
        VBox center = (VBox) root.getCenter();
        center.getChildren().setAll(center.getChildren().get(0),center.getChildren().get(1),body);
    }

    private VBox tile(String title,String value) {
        VBox box = new VBox(10,new Label(title),new Label(value));
        box.setPadding(new Insets(18)); box.setPrefWidth(290); box.setPrefHeight(110);
        box.setStyle("-fx-background-color:white;-fx-background-radius:10;-fx-border-color:#e4ebe8;-fx-border-radius:10;");
        box.getChildren().get(0).setStyle("-fx-text-fill:#71817e;-fx-font-size:11px;-fx-font-weight:bold;");
        box.getChildren().get(1).setStyle("-fx-text-fill:#173c36;-fx-font-size:16px;");
        return box;
    }

    private VBox medicinePanel() {
        VBox panel = new VBox(12);
        Label note = new Label("Local medicine catalogue (desktop database)");
        TextField name = new TextField(); name.setPromptText("Medicine name");
        TextField barcode = new TextField(); barcode.setPromptText("Barcode (optional)");
        TextField tablet = new TextField("0"); tablet.setPromptText("Tablet price");
        TextField strip = new TextField("0"); strip.setPromptText("Strip price");
        TextField box = new TextField("0"); box.setPromptText("Box price");
        Button save = new Button("Save medicine");
        Label result = new Label();
        save.setOnAction(e -> {
            try (java.sql.PreparedStatement p = db.prepareStatement("INSERT INTO desktop_medicines(name,barcode,tablet_price,strip_price,box_price) VALUES(?,?,?,?,?)")) {
                if (name.getText().trim().isEmpty()) { result.setText("Enter a medicine name."); return; }
                p.setString(1,name.getText().trim()); p.setString(2,barcode.getText().trim());
                p.setDouble(3,Double.parseDouble(tablet.getText())); p.setDouble(4,Double.parseDouble(strip.getText())); p.setDouble(5,Double.parseDouble(box.getText()));
                p.executeUpdate(); result.setText("Medicine saved.");
                name.clear(); barcode.clear();
            } catch (Exception ex) { result.setText("Could not save: " + ex.getMessage()); }
        });
        HBox prices = new HBox(10,tablet,strip,box);
        panel.getChildren().addAll(note,name,barcode,prices,save,result);
        return panel;
    }

    private void error(String title,String message) {
        Alert a = new Alert(Alert.AlertType.ERROR); a.setTitle(title); a.setHeaderText(title); a.setContentText(message); a.showAndWait();
        Platform.exit();
    }

    @Override public void stop() throws Exception { if (db != null && !db.isClosed()) db.close(); }
    public static void main(String[] args) { launch(args); }
}
