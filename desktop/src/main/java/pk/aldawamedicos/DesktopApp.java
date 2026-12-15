package pk.aldawamedicos;

import javafx.application.Application;
import javafx.geometry.*;
import javafx.scene.Scene;
import javafx.scene.control.*;
import javafx.scene.layout.*;
import javafx.scene.paint.Color;
import javafx.scene.text.Font;
import javafx.stage.Stage;
import javafx.stage.FileChooser;
import java.io.*;
import java.sql.*;
import java.text.SimpleDateFormat;
import java.util.*;

/**
 * Al-Dawa Medicos offline desktop ERP.
 * Java 8 / JavaFX 8. Data is stored in a local SQLite database.
 */
public class DesktopApp extends Application {
    private Connection db;
    private File databaseFile;
    private Stage stage;
    private BorderPane shell;
    private VBox content;
    private String username="admin", role="Administrator";
    private final Map<String,TextField> fields=new LinkedHashMap<String,TextField>();
    private final List<CartLine> cart=new ArrayList<CartLine>();
    private Label status=new Label("Ready • Offline database");
    private static final String[] NAV={"Dashboard","Point of Sale","Medicines & Stock","Customers","Suppliers","Purchases","Sales & Returns","Returns","Expenses","Cashbook","Account Payments","Reports","Users & Settings","Backup / Restore"};
    private static class CartLine {
        int id, qty, baseQty; String name, unit; double price;
        CartLine(int i,String n,int q,String u,double p,int b){id=i;name=n;qty=q;unit=u;price=p;baseQty=b;}
        double total(){return qty*price;}
    }

    public void start(Stage s) {
        stage=s;
        try { database(); login(); }
        catch(Exception e){ alert("Startup error",e.toString()); }
    }

    private void database() throws Exception {
        Class.forName("org.sqlite.JDBC");
        File dir=new File(System.getenv("APPDATA"),"AlDawaMedicos");
        if(!dir.exists()&&!dir.mkdirs()) throw new IOException("Cannot create "+dir);
        databaseFile=new File(dir,"al_dawa_medicos.db");
        db=DriverManager.getConnection("jdbc:sqlite:"+databaseFile.getAbsolutePath());
        try(Statement q=db.createStatement()){
            q.execute("PRAGMA foreign_keys=ON");
            q.execute("PRAGMA journal_mode=WAL");
            q.execute("CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY,username TEXT UNIQUE,password TEXT,role TEXT)");
            q.execute("INSERT OR IGNORE INTO users VALUES(1,'admin','admin123','Administrator')");
            q.execute("INSERT OR IGNORE INTO users VALUES(2,'cashier','cashier123','Cashier')");
            q.execute("CREATE TABLE IF NOT EXISTS medicines(id INTEGER PRIMARY KEY AUTOINCREMENT,name TEXT NOT NULL UNIQUE,barcode TEXT DEFAULT '',category TEXT DEFAULT '',company TEXT DEFAULT '',tablet_price REAL DEFAULT 0,strip_price REAL DEFAULT 0,box_price REAL DEFAULT 0,tablets_per_strip INTEGER DEFAULT 10,strips_per_box INTEGER DEFAULT 10,stock_tablets INTEGER DEFAULT 0,reorder_level INTEGER DEFAULT 0,expiry TEXT DEFAULT '')");
            q.execute("CREATE TABLE IF NOT EXISTS customers(id INTEGER PRIMARY KEY AUTOINCREMENT,name TEXT NOT NULL,phone TEXT DEFAULT '',address TEXT DEFAULT '',balance REAL DEFAULT 0)");
            q.execute("CREATE TABLE IF NOT EXISTS suppliers(id INTEGER PRIMARY KEY AUTOINCREMENT,name TEXT NOT NULL,phone TEXT DEFAULT '',address TEXT DEFAULT '',balance REAL DEFAULT 0)");
            q.execute("CREATE TABLE IF NOT EXISTS sales(id INTEGER PRIMARY KEY AUTOINCREMENT,invoice TEXT UNIQUE,date TEXT,total REAL,discount REAL,paid REAL,change_due REAL,customer_id INTEGER,username TEXT)");
            q.execute("CREATE TABLE IF NOT EXISTS sale_items(id INTEGER PRIMARY KEY AUTOINCREMENT,sale_id INTEGER,medicine_id INTEGER,name TEXT,unit TEXT,qty INTEGER,base_qty INTEGER,price REAL,total REAL)");
            q.execute("CREATE TABLE IF NOT EXISTS purchases(id INTEGER PRIMARY KEY AUTOINCREMENT,ref TEXT,date TEXT,supplier_id INTEGER,total REAL,paid REAL)");
            q.execute("CREATE TABLE IF NOT EXISTS purchase_items(id INTEGER PRIMARY KEY AUTOINCREMENT,purchase_id INTEGER,medicine_id INTEGER,qty_tablets INTEGER,cost REAL)");
            q.execute("CREATE TABLE IF NOT EXISTS expenses(id INTEGER PRIMARY KEY AUTOINCREMENT,date TEXT,category TEXT,description TEXT,amount REAL)");
            q.execute("CREATE TABLE IF NOT EXISTS cashbook(id INTEGER PRIMARY KEY AUTOINCREMENT,date TEXT,description TEXT,kind TEXT,amount REAL)");
            q.execute("CREATE TABLE IF NOT EXISTS account_transactions(id INTEGER PRIMARY KEY AUTOINCREMENT,date TEXT,party_type TEXT,party_id INTEGER,party_name TEXT,kind TEXT,amount REAL,note TEXT,user_name TEXT)");
            q.execute("CREATE TABLE IF NOT EXISTS return_records(id INTEGER PRIMARY KEY AUTOINCREMENT,kind TEXT,ref TEXT,medicine_id INTEGER,qty_tablets INTEGER,amount REAL,date TEXT,user_name TEXT)");
            q.execute("CREATE TABLE IF NOT EXISTS settings(k TEXT PRIMARY KEY,v TEXT)");
            q.execute("INSERT OR IGNORE INTO settings VALUES('shop_address','Aqsa Masjid, Main Mominabad Road, Karachi')");
            q.execute("INSERT OR IGNORE INTO settings VALUES('max_discount','10')");
            q.execute("INSERT OR IGNORE INTO settings VALUES('backup_dir','')");
        }
    }

    private void login(){
        VBox box=new VBox(13); box.setAlignment(Pos.CENTER); box.setPadding(new Insets(34)); box.setMaxWidth(400);
        box.setStyle("-fx-background-color:white;-fx-background-radius:12;-fx-effect:dropshadow(gaussian,rgba(0,0,0,.14),20,0,0,4);");
        Label brand=new Label("AL-DAWA MEDICOS"); brand.setFont(Font.font("Arial",26)); brand.setTextFill(Color.web("#123b36"));
        Label sub=new Label("OFFLINE PHARMACY ERP");
        TextField u=new TextField("admin"); u.setPromptText("Username");
        PasswordField p=new PasswordField(); p.setText("admin123"); p.setPromptText("Password");
        Label msg=new Label("Default: admin / admin123 • Change it after sign-in");
        Button go=primary("SIGN IN");
        Runnable auth=()->{try(PreparedStatement st=db.prepareStatement("SELECT role,password FROM users WHERE username=?")){
            st.setString(1,u.getText().trim());
            try(ResultSet rs=st.executeQuery()){if(rs.next()){
                String stored=rs.getString("password");String entered=p.getText();
                if(stored!=null && (stored.equals(hashPassword(entered)) || stored.equals(entered))){
                    if(!stored.startsWith("SHA256:"))try(PreparedStatement up=db.prepareStatement("UPDATE users SET password=? WHERE username=?")){up.setString(1,hashPassword(entered));up.setString(2,u.getText().trim());up.executeUpdate();}
                    username=u.getText().trim();role=rs.getString("role");main();
                }else msg.setText("Invalid login details");
            }else msg.setText("Invalid login details");}
        }catch(Exception ex){msg.setText(ex.getMessage());}};
        go.setOnAction(e->auth.run()); p.setOnAction(e->auth.run());
        box.getChildren().addAll(brand,sub,u,p,go,msg);
        StackPane root=new StackPane(box);root.setPadding(new Insets(20));root.setStyle("-fx-background-color:#edf3f1;");
        stage.setTitle("Al-Dawa Medicos");stage.setScene(new Scene(root,1280,800));stage.show();u.requestFocus();
    }

    private void main(){
        shell=new BorderPane();shell.setStyle("-fx-background-color:#f3f6f5;");
        VBox side=new VBox(6);side.setPadding(new Insets(20,12,16,12));side.setPrefWidth(215);side.setStyle("-fx-background-color:#123b36;");
        Label logo=new Label("AL-DAWA\nMEDICOS");logo.setTextFill(Color.WHITE);logo.setFont(Font.font("Arial",22));logo.setPadding(new Insets(5,8,20,8));side.getChildren().add(logo);
        for(String n:NAV){Button b=new Button(n);b.setMaxWidth(Double.MAX_VALUE);b.setPrefHeight(39);b.setAlignment(Pos.CENTER_LEFT);b.setStyle("-fx-background-color:transparent;-fx-text-fill:white;-fx-font-size:13px;-fx-padding:0 10;");b.setOnAction(e->page(n));side.getChildren().add(b);}
        Region grow=new Region();VBox.setVgrow(grow,Priority.ALWAYS);Label who=new Label(username+" • "+role);who.setTextFill(Color.LIGHTGRAY);
        Button out=new Button("Sign out");out.setOnAction(e->login());side.getChildren().addAll(grow,who,out);
        shell.setLeft(side);
        content=new VBox(14);content.setPadding(new Insets(24));shell.setCenter(content);
        stage.setTitle("Al-Dawa Medicos — Pharmacy ERP");stage.setScene(new Scene(shell,1280,800));stage.setMinWidth(1100);stage.setMinHeight(700);stage.show();
        page("Dashboard");
    }

    private void page(String name){
        content.getChildren().clear();
        Label title=new Label(name);title.setFont(Font.font("Arial",25));title.setTextFill(Color.web("#173c36"));
        HBox header=new HBox(title,new Region());HBox.setHgrow(header.getChildren().get(1),Priority.ALWAYS);
        content.getChildren().addAll(header,new Separator());
        if(name.equals("Dashboard")) dashboard();
        else if(name.equals("Point of Sale")) pos();
        else if(name.equals("Medicines & Stock")) medicines();
        else if(name.equals("Customers")) simpleTable("customers",new String[]{"name","phone","address","balance"},new String[]{"Customer name","Phone","Address","Opening balance"});
        else if(name.equals("Suppliers")) simpleTable("suppliers",new String[]{"name","phone","address","balance"},new String[]{"Supplier name","Phone","Address","Opening balance"});
        else if(name.equals("Expenses")) expenses();
        else if(name.equals("Cashbook")) cashbook();
        else if(name.equals("Account Payments")) accountPayments();
        else if(name.equals("Purchases")) purchases();
        else if(name.equals("Sales & Returns")) sales();
        else if(name.equals("Returns")) returnsPage();
        else if(name.equals("Reports")) reports();
        else if(name.equals("Users & Settings")) settings();
        else if(name.equals("Backup / Restore")) backup();
    }

    private void dashboard(){
        HBox cards=new HBox(12);
        cards.getChildren().addAll(tile("TODAY'S SALES",scalar("SELECT COALESCE(SUM(total),0) FROM sales WHERE date=date('now','localtime')")),
            tile("MEDICINE ITEMS",scalar("SELECT COUNT(*) FROM medicines")),tile("CUSTOMER RECEIVABLES",scalar("SELECT COALESCE(SUM(balance),0) FROM customers")),tile("SUPPLIER PAYABLES",scalar("SELECT COALESCE(SUM(balance),0) FROM suppliers")));
        content.getChildren().addAll(new Label("Welcome back, "+username),cards,new Label("Quick access: use the left menu or keyboard Tab / Enter."),status);
        Button sale=primary("NEW SALE  (F2)");sale.setOnAction(e->page("Point of Sale"));content.getChildren().add(sale);
    }
    private VBox tile(String t,String v){VBox b=new VBox(9,new Label(t),new Label(v));b.setPadding(new Insets(18));b.setPrefWidth(240);b.setStyle("-fx-background-color:white;-fx-background-radius:9;-fx-border-color:#e4ebe8;-fx-border-radius:9;");b.getChildren().get(0).setStyle("-fx-text-fill:#71817e;-fx-font-size:11px;-fx-font-weight:bold;");b.getChildren().get(1).setStyle("-fx-text-fill:#173c36;-fx-font-size:22px;-fx-font-weight:bold;");return b;}
    private String scalar(String sql){try(Statement s=db.createStatement();ResultSet r=s.executeQuery(sql)){return r.next()?String.format(Locale.US,"Rs %.2f",r.getDouble(1)):"0";}catch(Exception e){return "—";}}

    private void medicines(){
        TextField[] f={new TextField(),new TextField(),new TextField("0"),new TextField("0"),new TextField("0"),new TextField("10"),new TextField("10"),new TextField("0"),new TextField()};
        String[] labels={"Medicine name","Barcode","Tablet price","Strip price","Box price","Tablets per strip","Strips per box","Opening stock (tablets)","Expiry (YYYY-MM-DD)"};
        GridPane g=grid();for(int i=0;i<f.length;i++){g.add(new Label(labels[i]),(i%3)*2,(i/3));g.add(f[i],(i%3)*2+1,(i/3));}
        Button save=primary("SAVE MEDICINE");Button export= new Button("EXPORT CSV");Button imp=new Button("IMPORT CSV");Label msg=new Label();
        export.setOnAction(e->exportMedicines());imp.setOnAction(e->importMedicines());
        save.setOnAction(e->{try(PreparedStatement p=db.prepareStatement("INSERT INTO medicines(name,barcode,tablet_price,strip_price,box_price,tablets_per_strip,strips_per_box,stock_tablets,expiry) VALUES(?,?,?,?,?,?,?,?,?)")){
            if(f[0].getText().trim().isEmpty())throw new Exception("Medicine name is required");
            p.setString(1,f[0].getText().trim());p.setString(2,f[1].getText());p.setDouble(3,num(f[2]));p.setDouble(4,num(f[3]));p.setDouble(5,num(f[4]));p.setInt(6,(int)num(f[5]));p.setInt(7,(int)num(f[6]));p.setInt(8,(int)num(f[7]));p.setString(9,f[8].getText());p.executeUpdate();msg.setText("Saved successfully");for(TextField x:f)x.clear();
        }catch(Exception ex){msg.setText("Save failed: "+ex.getMessage());}});
        content.getChildren().addAll(new Label("Enter stock in base units (tablets). Strip and box quantities convert automatically in POS."),g,new HBox(8,save,imp,export),msg,table("SELECT id,name,barcode,tablet_price,strip_price,box_price,stock_tablets,expiry FROM medicines ORDER BY name",new String[]{"ID","Medicine","Barcode","Tablet Rs","Strip Rs","Box Rs","Stock (tabs)","Expiry"}));
    }


    private String csvValue(String s){return "\\""+(s==null?"":s.replace("\\"","\\"\\""))+"\\"";}
    private java.util.List<String> parseCsv(String line){
        java.util.List<String> out=new ArrayList<String>();StringBuilder b=new StringBuilder();boolean quoted=false;
        for(int i=0;i<line.length();i++){char ch=line.charAt(i);if(ch=='"'){if(quoted&&i+1<line.length()&&line.charAt(i+1)=='"'){b.append('"');i++;}else quoted=!quoted;}else if(ch==','&&!quoted){out.add(b.toString());b.setLength(0);}else b.append(ch);}
        out.add(b.toString());return out;
    }
    private void exportMedicines(){
        FileChooser fc=new FileChooser();fc.setTitle("Export medicines");fc.setInitialFileName("Al-Dawa-Medicines.csv");fc.getExtensionFilters().add(new FileChooser.ExtensionFilter("CSV files","*.csv"));File file=fc.showSaveDialog(stage);if(file==null)return;
        try(BufferedWriter w=new BufferedWriter(new FileWriter(file))){
            w.write("name,barcode,category,company,tablet_price,strip_price,box_price,tablets_per_strip,strips_per_box,stock_tablets,reorder_level,expiry");w.newLine();
            try(Statement s=db.createStatement();ResultSet r=s.executeQuery("SELECT name,barcode,category,company,tablet_price,strip_price,box_price,tablets_per_strip,strips_per_box,stock_tablets,reorder_level,expiry FROM medicines ORDER BY name")){
                while(r.next()){for(int i=1;i<=12;i++){if(i>1)w.write(",");w.write(csvValue(r.getString(i)));}w.newLine();}
            }
            alert("Export complete","Medicine list exported to "+file.getAbsolutePath());
        }catch(Exception ex){alert("Export failed",ex.getMessage());}
    }
    private void importMedicines(){
        FileChooser fc=new FileChooser();fc.setTitle("Import medicines CSV");fc.getExtensionFilters().add(new FileChooser.ExtensionFilter("CSV files","*.csv"));File file=fc.showOpenDialog(stage);if(file==null)return;
        int count=0;
        String sql="INSERT INTO medicines(name,barcode,category,company,tablet_price,strip_price,box_price,tablets_per_strip,strips_per_box,stock_tablets,reorder_level,expiry) VALUES(?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(name) DO UPDATE SET barcode=excluded.barcode,category=excluded.category,company=excluded.company,tablet_price=excluded.tablet_price,strip_price=excluded.strip_price,box_price=excluded.box_price,tablets_per_strip=excluded.tablets_per_strip,strips_per_box=excluded.strips_per_box,stock_tablets=excluded.stock_tablets,reorder_level=excluded.reorder_level,expiry=excluded.expiry";
        try(BufferedReader reader=new BufferedReader(new FileReader(file))){
            String line=reader.readLine();if(line==null)throw new Exception("CSV file is empty.");
            db.setAutoCommit(false);
            while((line=reader.readLine())!=null){if(line.trim().isEmpty())continue;java.util.List<String> a=parseCsv(line);if(a.size()!=12)throw new Exception("Invalid CSV row "+(count+2)+": expected 12 columns.");
                try(PreparedStatement p=db.prepareStatement(sql)){p.setString(1,a.get(0));p.setString(2,a.get(1));p.setString(3,a.get(2));p.setString(4,a.get(3));for(int i=4;i<=10;i++)p.setDouble(i+1,Double.parseDouble(a.get(i).trim()));p.setString(12,a.get(11));p.executeUpdate();}count++;
            }
            db.commit();db.setAutoCommit(true);backupQuiet();alert("Import complete",count+" medicine rows imported or updated.");
        }catch(Exception ex){try{db.rollback();db.setAutoCommit(true);}catch(Exception ignored){}alert("Import failed",ex.getMessage());}
    }

    private void pos(){
        HBox entry=new HBox(8);TextField search=new TextField();search.setPromptText("Medicine name or barcode");search.setPrefWidth(360);
        ComboBox<String> unit=new ComboBox<String>();unit.getItems().addAll("Tablet","Strip","Box");unit.setValue("Tablet");
        TextField qty=new TextField("1");qty.setPrefWidth(75);Button add=primary("ADD  (Enter)");
        entry.getChildren().addAll(search,unit,new Label("Qty"),qty,add);
        TableView<String[]> lines=new TableView<String[]>();lines.setPrefHeight(300);
        String[] cols={"Medicine","Unit","Qty","Price","Total"};
        for(int i=0;i<cols.length;i++){final int ix=i;TableColumn<String[],String> c=new TableColumn<String[],String>(cols[i]);c.setCellValueFactory(d->new javafx.beans.property.SimpleStringProperty(d.getValue()[ix]));c.setPrefWidth(i==0?300:120);lines.getColumns().add(c);}
        Label total=new Label("Total: Rs 0.00");total.setFont(Font.font(22));TextField discount=new TextField("0");discount.setPrefWidth(90);discount.setPromptText("Discount %");TextField paid=new TextField("0");paid.setPrefWidth(110);
        ComboBox<String> customer=new ComboBox<String>();customer.setEditable(true);customer.getItems().add("Walk-in");
        try(Statement s=db.createStatement();ResultSet r=s.executeQuery("SELECT name FROM customers ORDER BY name")){while(r.next())customer.getItems().add(r.getString(1));}catch(Exception ignored){}
        customer.setValue("Walk-in");
        Button remove=new Button("Remove selected"),complete=primary("COMPLETE SALE"),print=new Button("COMPLETE & PRINT");
        Runnable refresh=()->{lines.getItems().clear();double t=0;for(CartLine l:cart){lines.getItems().add(new String[]{l.name,l.unit,""+l.qty,String.format("%.2f",l.price),String.format("%.2f",l.total())});t+=l.total();}total.setText(String.format(Locale.US,"Total: Rs %.2f",t));};
        Runnable addLine=()->{try{
            int q=(int)Double.parseDouble(qty.getText());if(q<=0)throw new Exception("Quantity must be positive");
            try(PreparedStatement p=db.prepareStatement("SELECT id,name,tablet_price,strip_price,box_price,tablets_per_strip,strips_per_box,stock_tablets FROM medicines WHERE name LIKE ? OR barcode=? ORDER BY name LIMIT 1")){
                p.setString(1,"%"+search.getText().trim()+"%");p.setString(2,search.getText().trim());try(ResultSet r=p.executeQuery()){if(!r.next())throw new Exception("Medicine not found");
                    String u=unit.getValue();int base=q;double price=r.getDouble("tablet_price");
                    if(u.equals("Strip")){base=q*r.getInt("tablets_per_strip");price=r.getDouble("strip_price");}
                    if(u.equals("Box")){base=q*r.getInt("tablets_per_strip")*r.getInt("strips_per_box");price=r.getDouble("box_price");}
                    if(r.getInt("stock_tablets")<base)throw new Exception("Insufficient stock. Available tablets: "+r.getInt("stock_tablets"));
                    cart.add(new CartLine(r.getInt("id"),r.getString("name"),q,u,price,base));refresh.run();search.clear();qty.setText("1");search.requestFocus();
                }}
        }catch(Exception ex){alert("Cannot add item",ex.getMessage());}};
        add.setOnAction(e->addLine.run());search.setOnAction(e->addLine.run());qty.setOnAction(e->addLine.run());
        remove.setOnAction(e->{int i=lines.getSelectionModel().getSelectedIndex();if(i>=0){cart.remove(i);refresh.run();}});
        Runnable checkout=()->checkout(customer.getValue(),discount.getText(),paid.getText(),false);
        complete.setOnAction(e->checkout.run());print.setOnAction(e->checkout(customer.getValue(),discount.getText(),paid.getText(),true));
        HBox pay=new HBox(10,new Label("Customer"),customer,new Label("Discount %"),discount,new Label("Paid Rs"),paid,remove);
        content.getChildren().addAll(entry,lines,pay,total,new HBox(10,complete,print));
        stage.getScene().setOnKeyPressed(e->{if(e.getCode()==javafx.scene.input.KeyCode.F2)search.requestFocus();});
        search.requestFocus();
    }

    private void checkout(String customer,String discountText,String paidText,boolean doPrint){
        if(cart.isEmpty()){alert("Empty cart","Add at least one medicine.");return;}
        try{
            double sub=0;for(CartLine l:cart)sub+=l.total();
            double discountPercent=Double.parseDouble(discountText);double max=Double.parseDouble(setting("max_discount","10"));
            if(discountPercent<0||discountPercent>max)throw new Exception("Discount exceeds maximum allowed ("+max+"%).");
            double disc=sub*discountPercent/100.0;
            double total=sub-disc, received=Double.parseDouble(paidText);if(received<0)throw new Exception("Invalid paid amount");
            long cid=0;if(customer!=null&&!customer.equals("Walk-in")&&!customer.trim().isEmpty())try(PreparedStatement p=db.prepareStatement("SELECT id FROM customers WHERE name=?")){p.setString(1,customer);try(ResultSet r=p.executeQuery()){if(r.next())cid=r.getLong(1);}}
            db.setAutoCommit(false);
            String invoice="ADM-"+new SimpleDateFormat("yyyyMMdd-HHmmss").format(new java.util.Date());
            try(PreparedStatement p=db.prepareStatement("INSERT INTO sales(invoice,date,total,discount,paid,change_due,customer_id,username) VALUES(?,date('now','localtime'),?,?,?,?,?,?)")){
                p.setString(1,invoice);p.setDouble(2,total);p.setDouble(3,disc);p.setDouble(4,received);p.setDouble(5,Math.max(0,received-total));if(cid==0)p.setNull(6,Types.INTEGER);else p.setLong(6,cid);p.setString(7,username);p.executeUpdate();}
            long sid;try(Statement s=db.createStatement();ResultSet r=s.executeQuery("SELECT last_insert_rowid()")){r.next();sid=r.getLong(1);}
            for(CartLine l:cart){
                try(PreparedStatement p=db.prepareStatement("UPDATE medicines SET stock_tablets=stock_tablets-? WHERE id=? AND stock_tablets>=?")){p.setInt(1,l.baseQty);p.setInt(2,l.id);p.setInt(3,l.baseQty);if(p.executeUpdate()!=1)throw new Exception("Stock changed for "+l.name);}
                try(PreparedStatement p=db.prepareStatement("INSERT INTO sale_items(sale_id,medicine_id,name,unit,qty,base_qty,price,total) VALUES(?,?,?,?,?,?,?,?)")){p.setLong(1,sid);p.setInt(2,l.id);p.setString(3,l.name);p.setString(4,l.unit);p.setInt(5,l.qty);p.setInt(6,l.baseQty);p.setDouble(7,l.price);p.setDouble(8,l.total());p.executeUpdate();}
            }
            if(cid>0){try(PreparedStatement p=db.prepareStatement("UPDATE customers SET balance=balance+? WHERE id=?")){p.setDouble(1,Math.max(0,total-received));p.setLong(2,cid);p.executeUpdate();}}
            if(received>0){try(PreparedStatement cash=db.prepareStatement("INSERT INTO cashbook(date,description,kind,amount) VALUES(date('now','localtime'),?,'IN',?)")){cash.setString(1,"Sale "+invoice);cash.setDouble(2,Math.min(received,total));cash.executeUpdate();}}
            db.commit();db.setAutoCommit(true);cart.clear();page("Point of Sale");backupQuiet();
            if(doPrint)printReceipt(invoice,total,disc,received);
        }catch(Exception ex){try{db.rollback();db.setAutoCommit(true);}catch(Exception ignored){}alert("Sale failed",ex.getMessage());}
    }

    private void printReceipt(String invoice,double total,double disc,double paid){
        String address=setting("shop_address","Aqsa Masjid, Main Mominabad Road, Karachi");
        TextArea receipt=new TextArea("AL-DAWA MEDICOS\n"+address+"\nInvoice: "+invoice+"\n"+new java.util.Date()+"\n------------------------------\nSubtotal: Rs "+(total+disc)+"\nDiscount: Rs "+disc+"\nTOTAL: Rs "+total+"\nPaid: Rs "+paid+"\nChange: Rs "+Math.max(0,paid-total)+"\nThank you");
        try{javafx.print.PrinterJob job=javafx.print.PrinterJob.createPrinterJob();if(job!=null&&job.showPrintDialog(stage)){receipt.setVisible(true);if(job.printPage(receipt))job.endJob();}}catch(Exception ex){alert("Print",ex.getMessage());}
    }

    private void simpleTable(String table,String[] cols,String[] labels){
        TextField[] f=new TextField[cols.length];GridPane g=grid();
        for(int i=0;i<cols.length;i++){f[i]=new TextField();f[i].setPromptText(labels[i]);g.add(f[i],i%2,(i/2));}
        Button save=primary("SAVE");Label msg=new Label();
        save.setOnAction(e->{try{StringBuilder sql=new StringBuilder("INSERT INTO "+table+"(");StringBuilder vals=new StringBuilder(" VALUES(");for(int i=0;i<cols.length;i++){if(i>0){sql.append(",");vals.append(",");}sql.append(cols[i]);vals.append("?");}sql.append(")").append(vals).append(")");try(PreparedStatement p=db.prepareStatement(sql.toString())){for(int i=0;i<f.length;i++){if(cols[i].equals("balance"))p.setDouble(i+1,num(f[i]));else p.setString(i+1,f[i].getText());}p.executeUpdate();msg.setText("Saved");for(TextField x:f)x.clear();}}catch(Exception ex){msg.setText(ex.getMessage());}});
        content.getChildren().addAll(g,save,msg,table("SELECT "+join(cols)+" FROM "+table+" ORDER BY id DESC LIMIT 300",cols));
    }

    private void purchases(){
        TextField med=new TextField();med.setPromptText("Medicine exact name");TextField qty=new TextField("1");qty.setPromptText("Quantity in tablets");TextField cost=new TextField("0");cost.setPromptText("Total cost");TextField supplier=new TextField();supplier.setPromptText("Supplier name");Button save=primary("RECORD PURCHASE");Label msg=new Label();
        save.setOnAction(e->{try{int mid;try(PreparedStatement p=db.prepareStatement("SELECT id FROM medicines WHERE name=?")){p.setString(1,med.getText());try(ResultSet r=p.executeQuery()){if(!r.next())throw new Exception("Medicine not found");mid=r.getInt(1);}}
            int q=Integer.parseInt(qty.getText());double c=Double.parseDouble(cost.getText());long sid=0;try(PreparedStatement p=db.prepareStatement("SELECT id FROM suppliers WHERE name=?")){p.setString(1,supplier.getText());try(ResultSet r=p.executeQuery()){if(r.next())sid=r.getLong(1);}}
            db.setAutoCommit(false);try(PreparedStatement p=db.prepareStatement("INSERT INTO purchases(ref,date,supplier_id,total,paid) VALUES(?,date('now','localtime'),?,?,0)")){p.setString(1,"PUR-"+System.currentTimeMillis());if(sid==0)p.setNull(2,Types.INTEGER);else p.setLong(2,sid);p.setDouble(3,c);p.executeUpdate();}
            long pid;try(Statement s=db.createStatement();ResultSet r=s.executeQuery("SELECT last_insert_rowid()")){r.next();pid=r.getLong(1);}
            try(PreparedStatement p=db.prepareStatement("INSERT INTO purchase_items(purchase_id,medicine_id,qty_tablets,cost) VALUES(?,?,?,?)")){p.setLong(1,pid);p.setInt(2,mid);p.setInt(3,q);p.setDouble(4,c);p.executeUpdate();}
            try(PreparedStatement p=db.prepareStatement("UPDATE medicines SET stock_tablets=stock_tablets+? WHERE id=?")){p.setInt(1,q);p.setInt(2,mid);p.executeUpdate();}
            if(sid>0)try(PreparedStatement p=db.prepareStatement("UPDATE suppliers SET balance=balance+? WHERE id=?")){p.setDouble(1,c);p.setLong(2,sid);p.executeUpdate();}
            db.commit();db.setAutoCommit(true);msg.setText("Purchase recorded and stock updated.");backupQuiet();
        }catch(Exception ex){try{db.rollback();db.setAutoCommit(true);}catch(Exception ignored){}msg.setText(ex.getMessage());}});
        content.getChildren().addAll(new Label("Enter purchased quantity in base tablets."),new HBox(8,med,qty,cost,supplier,save),msg,table("SELECT * FROM purchases ORDER BY id DESC LIMIT 200",new String[]{"id","ref","date","supplier_id","total","paid"}));
    }

    private void expenses(){
        TextField cat=new TextField();cat.setPromptText("Category");TextField desc=new TextField();desc.setPromptText("Description");TextField amt=new TextField();amt.setPromptText("Amount Rs");Button add=primary("SAVE EXPENSE");Label msg=new Label();
        add.setOnAction(e->{try(PreparedStatement p=db.prepareStatement("INSERT INTO expenses(date,category,description,amount) VALUES(date('now','localtime'),?,?,?)")){p.setString(1,cat.getText());p.setString(2,desc.getText());p.setDouble(3,Double.parseDouble(amt.getText()));p.executeUpdate();msg.setText("Expense saved");backupQuiet();}catch(Exception ex){msg.setText(ex.getMessage());}});
        content.getChildren().addAll(new HBox(8,cat,desc,amt,add),msg,table("SELECT * FROM expenses ORDER BY id DESC LIMIT 300",new String[]{"id","date","category","description","amount"}));
    }
    private void cashbook(){
        TextField desc=new TextField();desc.setPromptText("Description");TextField amount=new TextField();amount.setPromptText("Amount Rs");ComboBox<String> kind=new ComboBox<String>();kind.getItems().addAll("IN","OUT");kind.setValue("IN");Button save=primary("POST CASH ENTRY");Label msg=new Label();
        save.setOnAction(e->{try(PreparedStatement p=db.prepareStatement("INSERT INTO cashbook(date,description,kind,amount) VALUES(date('now','localtime'),?,?,?)")){p.setString(1,desc.getText());p.setString(2,kind.getValue());p.setDouble(3,Double.parseDouble(amount.getText()));p.executeUpdate();msg.setText("Cash entry saved");}catch(Exception ex){msg.setText(ex.getMessage());}});
        content.getChildren().addAll(new HBox(8,desc,kind,amount,save),msg,table("SELECT * FROM cashbook ORDER BY id DESC LIMIT 300",new String[]{"id","date","description","kind","amount"}));
    }


    private void returnsPage(){
        ComboBox<String> kind=new ComboBox<String>();kind.getItems().addAll("Sale return","Purchase return");kind.setValue("Sale return");
        TextField ref=new TextField();ref.setPromptText("Original invoice / purchase ref");
        TextField med=new TextField();med.setPromptText("Exact medicine name");
        TextField qty=new TextField();qty.setPromptText("Quantity in tablets");
        TextField amount=new TextField();amount.setPromptText("Refund / credit Rs");
        Label msg=new Label();Button post=primary("POST RETURN");
        post.setOnAction(e->{
            try{
                int q=Integer.parseInt(qty.getText().trim());double a=Double.parseDouble(amount.getText().trim());
                if(q<=0||a<0)throw new Exception("Enter a valid quantity and amount.");
                boolean sale=kind.getValue().startsWith("Sale");String k=sale?"SALE":"PURCHASE";
                long mid,party=0;int original,returned=0;double lineTotal;
                String sql=sale
                    ?"SELECT si.medicine_id,si.base_qty,si.total FROM sale_items si JOIN sales s ON s.id=si.sale_id JOIN medicines m ON m.id=si.medicine_id WHERE s.invoice=? AND m.name=?"
                    :"SELECT pi.medicine_id,pi.qty_tablets,pi.cost,COALESCE(p.supplier_id,0) FROM purchase_items pi JOIN purchases p ON p.id=pi.purchase_id JOIN medicines m ON m.id=pi.medicine_id WHERE p.ref=? AND m.name=?";
                try(PreparedStatement p=db.prepareStatement(sql)){p.setString(1,ref.getText().trim());p.setString(2,med.getText().trim());try(ResultSet r=p.executeQuery()){
                    if(!r.next())throw new Exception("Original reference or medicine was not found.");
                    mid=r.getLong(1);original=r.getInt(2);lineTotal=r.getDouble(3);if(!sale)party=r.getLong(4);
                }}
                try(PreparedStatement p=db.prepareStatement("SELECT COALESCE(SUM(qty_tablets),0) FROM return_records WHERE kind=? AND ref=? AND medicine_id=?")){
                    p.setString(1,k);p.setString(2,ref.getText().trim());p.setLong(3,mid);try(ResultSet r=p.executeQuery()){r.next();returned=r.getInt(1);}
                }
                if(q>original-returned)throw new Exception("Return quantity exceeds remaining original quantity.");
                if(a>lineTotal*q/(double)original+0.01)throw new Exception("Refund exceeds the value of the returned quantity.");
                db.setAutoCommit(false);
                try(PreparedStatement p=db.prepareStatement("INSERT INTO return_records(kind,ref,medicine_id,qty_tablets,amount,date,user_name) VALUES(?,?,?,?,?,date('now','localtime'),?)")){
                    p.setString(1,k);p.setString(2,ref.getText().trim());p.setLong(3,mid);p.setInt(4,q);p.setDouble(5,a);p.setString(6,username);p.executeUpdate();
                }
                String stockSql=sale?"UPDATE medicines SET stock_tablets=stock_tablets+? WHERE id=?":"UPDATE medicines SET stock_tablets=stock_tablets-? WHERE id=? AND stock_tablets>=?";
                try(PreparedStatement p=db.prepareStatement(stockSql)){p.setInt(1,q);p.setLong(2,mid);if(!sale)p.setInt(3,q);if(p.executeUpdate()!=1)throw new Exception("Not enough stock to return to supplier.");}
                if(!sale&&party>0)try(PreparedStatement p=db.prepareStatement("UPDATE suppliers SET balance=MAX(0,balance-?) WHERE id=?")){p.setDouble(1,a);p.setLong(2,party);p.executeUpdate();}
                try(PreparedStatement p=db.prepareStatement("INSERT INTO cashbook(date,description,kind,amount) VALUES(date('now','localtime'),?,?,?)")){
                    p.setString(1,k+" return "+ref.getText().trim());p.setString(2,sale?"OUT":"IN");p.setDouble(3,a);p.executeUpdate();
                }
                db.commit();db.setAutoCommit(true);msg.setText("Return recorded and stock updated.");qty.clear();amount.clear();backupQuiet();
            }catch(Exception ex){try{db.rollback();db.setAutoCommit(true);}catch(Exception ignored){}msg.setText("Return failed: "+ex.getMessage());}
        });
        content.getChildren().addAll(new Label("Process returns against an original sale or purchase. Enter quantity in base tablets."),new HBox(8,kind,ref,med),new HBox(8,qty,amount,post),msg,table("SELECT id,date,kind,ref,medicine_id,qty_tablets,amount,user_name FROM return_records ORDER BY id DESC LIMIT 300",new String[]{"ID","Date","Type","Reference","Medicine ID","Qty tablets","Amount","User"}));
    }

    private void accountPayments(){
        ComboBox<String> kind=new ComboBox<String>();kind.getItems().addAll("Receive from customer","Pay to supplier");kind.setValue("Receive from customer");
        TextField party=new TextField();party.setPromptText("Exact customer / supplier name");
        TextField amount=new TextField();amount.setPromptText("Amount Rs");
        TextField note=new TextField();note.setPromptText("Payment note / reference");
        Label msg=new Label();Button post=primary("POST PAYMENT");
        post.setOnAction(e->{
            String k=kind.getValue();String table=k.startsWith("Receive")?"customers":"suppliers";
            String type=k.startsWith("Receive")?"CUSTOMER":"SUPPLIER";
            String cashKind=k.startsWith("Receive")?"IN":"OUT";
            try{
                double value=Double.parseDouble(amount.getText().trim());if(value<=0)throw new Exception("Enter an amount greater than zero.");
                long id;double balance;
                try(PreparedStatement p=db.prepareStatement("SELECT id,balance FROM "+table+" WHERE name=? ORDER BY id LIMIT 1")){
                    p.setString(1,party.getText().trim());try(ResultSet r=p.executeQuery()){if(!r.next())throw new Exception(type+" not found. Check the exact name.");id=r.getLong(1);balance=r.getDouble(2);}
                }
                if(value>balance+0.0001)throw new Exception("Amount is greater than the outstanding balance (Rs "+String.format(Locale.US,"%.2f",balance)+").");
                db.setAutoCommit(false);
                try(PreparedStatement p=db.prepareStatement("UPDATE "+table+" SET balance=balance-? WHERE id=?")){p.setDouble(1,value);p.setLong(2,id);p.executeUpdate();}
                try(PreparedStatement p=db.prepareStatement("INSERT INTO account_transactions(date,party_type,party_id,party_name,kind,amount,note,user_name) VALUES(date('now','localtime'),?,?,?,?,?,?,?)")){
                    p.setString(1,type);p.setLong(2,id);p.setString(3,party.getText().trim());p.setString(4,cashKind);p.setDouble(5,value);p.setString(6,note.getText());p.setString(7,username);p.executeUpdate();
                }
                try(PreparedStatement p=db.prepareStatement("INSERT INTO cashbook(date,description,kind,amount) VALUES(date('now','localtime'),?,?,?)")){
                    p.setString(1,(type.equals("CUSTOMER")?"Customer receipt: ":"Supplier payment: ")+party.getText().trim());p.setString(2,cashKind);p.setDouble(3,value);p.executeUpdate();
                }
                db.commit();db.setAutoCommit(true);msg.setText("Payment posted successfully. Updated balance: Rs "+String.format(Locale.US,"%.2f",balance-value));amount.clear();note.clear();backupQuiet();
            }catch(Exception ex){try{db.rollback();db.setAutoCommit(true);}catch(Exception ignored){}msg.setText("Payment not posted: "+ex.getMessage());}
        });
        content.getChildren().addAll(new Label("Record customer receipts or supplier payments here. This screen works even when the POS cart is empty."),new HBox(10,kind,party,amount),new HBox(10,note,post),msg,table("SELECT id,date,party_type,party_name,kind,amount,note,user_name FROM account_transactions ORDER BY id DESC LIMIT 300",new String[]{"ID","Date","Type","Account","Cash","Amount","Note","User"}));
    }

    private void sales(){content.getChildren().addAll(new Label("Sales history"),table("SELECT id,invoice,date,total,discount,paid,change_due,customer_id,username FROM sales ORDER BY id DESC LIMIT 500",new String[]{"ID","Invoice","Date","Total","Discount","Paid","Change","Customer","Cashier"}));}
    private void reports(){content.getChildren().addAll(tile("TOTAL SALES",scalar("SELECT COALESCE(SUM(total),0) FROM sales")),tile("TOTAL PURCHASES",scalar("SELECT COALESCE(SUM(total),0) FROM purchases")),tile("TOTAL EXPENSES",scalar("SELECT COALESCE(SUM(amount),0) FROM expenses")),tile("STOCK VALUE (COST NOT SET)",scalar("SELECT COUNT(*) FROM medicines WHERE stock_tablets<=reorder_level")),new Label("Low stock medicines"),table("SELECT id,name,stock_tablets,reorder_level,expiry FROM medicines WHERE stock_tablets<=reorder_level ORDER BY stock_tablets",new String[]{"ID","Medicine","Stock","Reorder","Expiry"}));}
    private void settings(){
        TextField disc=new TextField(setting("max_discount","10"));disc.setPromptText("Maximum discount %");TextField address=new TextField(setting("shop_address","Aqsa Masjid, Main Mominabad Road, Karachi"));address.setPromptText("Receipt address");
        Button save=primary("SAVE SETTINGS");Label msg=new Label();save.setOnAction(e->{try{double d=Double.parseDouble(disc.getText());if(d<0||d>100)throw new Exception("Discount must be between 0 and 100.");setSetting("max_discount",disc.getText());setSetting("shop_address",address.getText());msg.setText("Settings saved");}catch(Exception ex){msg.setText(ex.getMessage());}});
        PasswordField oldPass=new PasswordField(),newPass=new PasswordField(),confirmPass=new PasswordField();oldPass.setPromptText("Current password");newPass.setPromptText("New password (6+ characters)");confirmPass.setPromptText("Confirm new password");
        Button change=primary("CHANGE MY PASSWORD");change.setOnAction(e->{try{
            String stored;try(PreparedStatement p=db.prepareStatement("SELECT password FROM users WHERE username=?")){p.setString(1,username);try(ResultSet r=p.executeQuery()){if(!r.next())throw new Exception("User account not found.");stored=r.getString(1);}}
            if(!stored.equals(oldPass.getText())&&!stored.equals(hashPassword(oldPass.getText())))throw new Exception("Current password is incorrect.");
            if(newPass.getText().length()<6)throw new Exception("New password must contain at least 6 characters.");
            if(!newPass.getText().equals(confirmPass.getText()))throw new Exception("New passwords do not match.");
            try(PreparedStatement p=db.prepareStatement("UPDATE users SET password=? WHERE username=?")){p.setString(1,hashPassword(newPass.getText()));p.setString(2,username);p.executeUpdate();}
            oldPass.clear();newPass.clear();confirmPass.clear();msg.setText("Password changed successfully.");
        }catch(Exception ex){msg.setText("Password not changed: "+ex.getMessage());}});
        content.getChildren().addAll(new Label("First sign-in defaults: admin / admin123 or cashier / cashier123. Change your password below before entering real data."),new HBox(8,new Label("Max discount %"),disc),new HBox(8,new Label("Receipt address"),address),save,new Label("Change your signed-in account password"),new HBox(8,oldPass,newPass,confirmPass,change),msg,table("SELECT id,username,role FROM users",new String[]{"ID","Username","Role"}));
    }
    private void backup(){
        TextField path=new TextField(setting("backup_dir",""));path.setPromptText("Backup folder (blank = default)");
        Button save=primary("SAVE BACKUP FOLDER"),now=new Button("BACK UP NOW"),restore=new Button("RESTORE FROM BACKUP");Label msg=new Label();
        save.setOnAction(e->{setSetting("backup_dir",path.getText());msg.setText("Backup folder saved");});
        now.setOnAction(e->{try{backupNow();msg.setText("Backup created.");}catch(Exception ex){msg.setText(ex.getMessage());}});
        restore.setOnAction(e->{FileChooser fc=new FileChooser();fc.setTitle("Choose Al-Dawa database backup");fc.getExtensionFilters().add(new FileChooser.ExtensionFilter("SQLite backup","*.db"));File source=fc.showOpenDialog(stage);if(source==null)return;
            Alert confirm=new Alert(Alert.AlertType.CONFIRMATION,"This will replace the current pharmacy database. Continue?",ButtonType.YES,ButtonType.NO);confirm.setHeaderText("Restore backup");if(confirm.showAndWait().orElse(ButtonType.NO)!=ButtonType.YES)return;
            try{try(Statement s=db.createStatement()){s.execute("PRAGMA wal_checkpoint(FULL)");}db.close();java.nio.file.Files.copy(source.toPath(),databaseFile.toPath(),java.nio.file.StandardCopyOption.REPLACE_EXISTING);database();msg.setText("Backup restored. Reopen the screen to refresh the data.");}catch(Exception ex){msg.setText("Restore failed: "+ex.getMessage());}});
        content.getChildren().addAll(new Label("Automatic backup after sales, purchases, payments and returns. Restore replaces the current database."),path,new HBox(8,save,now,restore),msg);
    }

    private void backupQuiet(){try{backupNow();}catch(Exception ignored){}}
    private void backupNow() throws Exception{
        String dest=setting("backup_dir","");File dir=dest.trim().isEmpty()?new File(System.getenv("APPDATA"),"AlDawaMedicos\\backups"):new File(dest);
        if(!dir.exists()&&!dir.mkdirs())throw new IOException("Cannot create backup folder "+dir);
        File out=new File(dir,"al_dawa_backup_"+new SimpleDateFormat("yyyyMMdd_HHmmss").format(new java.util.Date())+".db");
        try(Statement s=db.createStatement()){s.execute("PRAGMA wal_checkpoint(FULL)");}
        try(InputStream in=new FileInputStream(databaseFile);OutputStream os=new FileOutputStream(out)){byte[] b=new byte[8192];int n;while((n=in.read(b))>0)os.write(b,0,n);}
    }


    private String hashPassword(String value) throws Exception {
        byte[] bytes=java.security.MessageDigest.getInstance("SHA-256").digest(value.getBytes("UTF-8"));
        StringBuilder out=new StringBuilder("SHA256:");
        for(byte b:bytes)out.append(String.format(Locale.US,"%02x",b&0xff));
        return out.toString();
    }
    private String join(String[] a){StringBuilder b=new StringBuilder();for(int i=0;i<a.length;i++){if(i>0)b.append(",");b.append(a[i]);}return b.toString();}
    private GridPane grid(){GridPane g=new GridPane();g.setHgap(10);g.setVgap(10);g.setPadding(new Insets(10));for(int i=0;i<6;i++)g.getColumnConstraints().add(new ColumnConstraints(150));return g;}
    private double num(TextField f){return Double.parseDouble(f.getText().trim());}
    private String setting(String k,String d){try(PreparedStatement p=db.prepareStatement("SELECT v FROM settings WHERE k=?")){p.setString(1,k);try(ResultSet r=p.executeQuery()){return r.next()?r.getString(1):d;}}catch(Exception e){return d;}}
    private void setSetting(String k,String v){try(PreparedStatement p=db.prepareStatement("INSERT OR REPLACE INTO settings(k,v) VALUES(?,?)")){p.setString(1,k);p.setString(2,v);p.executeUpdate();}catch(Exception e){alert("Settings",e.getMessage());}}
    private Button primary(String t){Button b=new Button(t);b.setPrefHeight(39);b.setStyle("-fx-background-color:#147d68;-fx-text-fill:white;-fx-font-weight:bold;-fx-background-radius:6;-fx-padding:8 18;");return b;}
    private void alert(String h,String m){Alert a=new Alert(Alert.AlertType.INFORMATION);a.setTitle("Al-Dawa Medicos");a.setHeaderText(h);a.setContentText(m);a.showAndWait();}
    private TableView<String[]> table(String sql,String[] names){
        TableView<String[]> tv=new TableView<String[]>();tv.setPrefHeight(270);
        for(int i=0;i<names.length;i++){final int x=i;TableColumn<String[],String> c=new TableColumn<String[],String>(names[i]);c.setCellValueFactory(d->new javafx.beans.property.SimpleStringProperty(x<d.getValue().length?d.getValue()[x]:""));c.setPrefWidth(Math.max(90,850/names.length));tv.getColumns().add(c);}
        try(Statement s=db.createStatement();ResultSet r=s.executeQuery(sql)){while(r.next()){String[] row=new String[names.length];for(int i=0;i<names.length;i++)row[i]=r.getString(i+1);tv.getItems().add(row);}}catch(Exception e){status.setText(e.getMessage());}
        return tv;
    }
    public void stop() throws Exception {if(db!=null&&!db.isClosed())db.close();}
    public static void main(String[] a){launch(a);}
}