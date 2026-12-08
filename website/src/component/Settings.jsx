import React from "react";
import "bootstrap/dist/css/bootstrap.css";
import Tab from "react-bootstrap/Tab";
import Tabs from "react-bootstrap/Tabs";
import SettingGeneral from "./SettingsGeneral";
import SettingLetterScheme from "./SettingLetterScheme";
import Collapse from "react-bootstrap/Collapse";

const CORNER_BUFFERS = "UFR UBL UBR UFL LBU LFU LFD LDB FUL FUR FRD FDL RFU RBU RBD RFD BUR BUL BLD BRD DFL DFR DBR DBL".split(" ");
const EDGE_BUFFERS = "UF UB UR UL LU LF LD LB FU FR FD FL RU RB RD RF BU BL BD BR DF DR DB DL".split(" ");
const ORIENTATIONS = [
  "white-green", "white-blue", "white-orange", "white-red",
  "green-white", "green-yellow", "green-orange", "green-red",
  "yellow-green", "yellow-blue", "yellow-orange", "yellow-red",
  "blue-white", "blue-yellow", "blue-orange", "blue-red",
  "orange-white", "orange-green", "orange-yellow", "orange-blue",
  "red-white", "red-green", "red-yellow", "red-blue",
];

class Setting extends React.Component {
  constructor(props) {
    super(props);
    this.state = this.constructor_func(props);
  }

  constructor_func = (props) => {
    let state =
      localStorage.getItem("setting") === null
        ? {
            open: false,
            setting_save_statue: "",
            import_setting: {},
            setting_save: {},
            parse_with_letter_pair: true,
            gen_with_move_count: true,
            edge_buffer: "UF",
            corner_buffer: "UFR",
            cube_oreintation : "yellow-green",
            scramble_type : "3x3",
            GEN_PARSED_TO_CUBEDB: true,
            letter_pair_dict: this.get_letter_pair_dict(),
          }
        : {
            open: false,
            setting_save_statue: "",
            import_setting: {},
            setting_save: {},
            parse_with_letter_pair: props.cur_setting["PARSE_TO_LETTER_PAIR"],
            gen_with_move_count: props.cur_setting["GEN_WITH_MOVE_COUNT"],
            edge_buffer: props.cur_setting["EDGES_BUFFER"],
            corner_buffer: props.cur_setting["CORNER_BUFFER"],
            cube_oreintation : props.cur_setting["CUBE_OREINTATION"],
            scramble_type : props.cur_setting["SCRAMBLE_TYPE"],
            GEN_PARSED_TO_CUBEDB: true,
            letter_pair_dict: JSON.parse(
              props.cur_setting["LETTER_PAIRS_DICT"]
            ),
          };
    return state;
  };
  componentDidMount() {
    if (localStorage.getItem("setting") !== null) {
      JSON.parse(localStorage.getItem("setting"));
      this.props.export_setting(JSON.parse(localStorage.getItem("setting")));
    } else {
      this.handle_save_setting();
    }
  }
  updateSettingState = (nextState) => {
    this.setState(nextState, this.handle_save_setting);
  };
  handle_move_count_change = (event) => {
    this.updateSettingState({ gen_with_move_count: event.target.checked });
  };
  handle_apply_letter_pairs_change = (event) => {
    this.updateSettingState({ parse_with_letter_pair: event.target.checked });
  };
  handle_corner_buffer = (event) => {
    this.updateSettingState({ corner_buffer: event.target.value });
  };
  handle_edge_buffer = (event) => {
    this.updateSettingState({ edge_buffer: event.target.value });
  };
  handle_cube_oreintation = (event) => {
    this.updateSettingState({ cube_oreintation: event.target.value });
  };
  handle_scramble_type = (event) => {
    this.updateSettingState({ scramble_type: event.target.value });
  };


  handle_letter_pair_dict = (event) => {
    const letter_pair_dict_new = { ...this.state.letter_pair_dict };
    letter_pair_dict_new[event.target.id] = event.target.value;
    this.updateSettingState({ letter_pair_dict: letter_pair_dict_new });
  };

  handle_save_setting = () => {
    const setting = {
      EDGES_BUFFER: this.state.edge_buffer,
      CORNER_BUFFER: this.state.corner_buffer,
      CUBE_OREINTATION : this.state.cube_oreintation,
      SCRAMBLE_TYPE : this.state.scramble_type,
      PARSE_TO_LETTER_PAIR: this.state.parse_with_letter_pair,
      GEN_WITH_MOVE_COUNT: this.state.gen_with_move_count,
      GEN_PARSED_TO_CUBEDB: this.state.GEN_PARSED_TO_CUBEDB,
      ID: this.props.id,
      LETTER_PAIRS_DICT: JSON.stringify(this.state.letter_pair_dict),
    };
    this.setState({ setting_save: setting });
    this.props.export_setting(setting);
    this.setState({ setting_save_statue: "" });
  };
  handle_import_onClick = (event) => {
    let new_settings = JSON.parse(this.state.import_setting);
    this.setState({ setting_save: JSON.parse(this.state.import_setting) });
    this.props.export_setting(new_settings);
  };
  handle_import_onChange = (event) => {
    let setting = event.target.value;
    this.setState({ import_setting: setting });
  };
  handle_cubedb_txt = (event) => {
    this.setState({ GEN_PARSED_TO_CUBEDB: event.target.checked });
    this.setState({ setting_save_statue: " - Changes unsaved" });
  };
  handle_reset_setting = () => {
    if (window.confirm("Are you sure you want to reset settings?")) {
      console.log("here");
      localStorage.removeItem("setting");
      const setting = {
        EDGES_BUFFER: "UF",
        CORNER_BUFFER: "UFR",
        CUBE_OREINTATION: "yellow-green",
        PARSE_TO_LETTER_PAIR: true,
        GEN_WITH_MOVE_COUNT: true,
        GEN_PARSED_TO_CUBEDB: true,
        ID: this.props.id,
        LETTER_PAIRS_DICT: JSON.stringify(this.get_letter_pair_dict()),
      };
      this.setState({ setting_save: setting });
      this.props.export_setting(setting);
      this.setState({ setting_save_statue: "" });
      window.location.reload();
    }
  };
  get_letter_pair_dict = () => {
    let letter_pair_dict = {
      UBL: "A",
      UBR: "B",
      UFR: "C",
      UFL: "D",
      LBU: "E",
      LFU: "F",
      LFD: "G",
      LDB: "H",
      FUL: "I",
      FUR: "J",
      FRD: "K",
      FDL: "L",
      RFU: "M",
      RBU: "N",
      RBD: "O",
      RFD: "P",
      BUR: "Q",
      BUL: "R",
      BLD: "S",
      BRD: "T",
      DFL: "U",
      DFR: "V",
      DBR: "W",
      DBL: "X",
      UB: "A",
      UR: "B",
      UF: "C",
      UL: "D",
      LU: "E",
      LF: "F",
      LD: "G",
      LB: "H",
      FU: "I",
      FR: "J",
      FD: "K",
      FL: "L",
      RU: "M",
      RB: "N",
      RD: "O",
      RF: "P",
      BU: "Q",
      BL: "R",
      BD: "S",
      BR: "T",
      DF: "U",
      DR: "V",
      DB: "W",
      DL: "X",
    };
    return letter_pair_dict;
  };
  render_embedded_settings = () => {
    const connected = this.props.cubeConnected;
    return (
      <div className="preferences_groups">
        <section aria-labelledby="cube-group">
          <h3 id="cube-group">Connection</h3>
          <div className="cube_connection_row">
            <div className="cube_connection_name">
              <strong>{this.props.cubeName || "GAN smart cube"}</strong>
              <span role="status">{connected ? "Connected" : this.props.cubeConnecting ? "Connecting…" : "Disconnected"}</span>
            </div>
            <button type="button" className="cube_connect_action" disabled={this.props.cubeConnecting}
              onClick={connected ? this.props.onDisconnectCube : this.props.onManageCube}>
              {connected ? "Disconnect" : "Connect"}
            </button>
          </div>
          {this.props.connectionNotice && <p className="cube_connection_notice" role="status">{this.props.connectionNotice}</p>}
          {this.props.onScanAllDevices && (
            <button type="button" className="cube_connect_action" onClick={this.props.onScanAllDevices}>Scan all devices</button>
          )}
          <button type="button" className="cube_reset_action" onClick={() => this.props.onResetCube()}>Reset cube</button>
        </section>

        <section aria-labelledby="cube-setup">
          <h3 id="cube-setup">Cube setup</h3>
          <label className="preference_row">
            <span>Corner buffer</span>
            <select value={this.state.corner_buffer} onChange={this.handle_corner_buffer}>
              {CORNER_BUFFERS.map((buffer) => <option key={buffer} value={buffer}>{buffer}</option>)}
            </select>
          </label>
          <label className="preference_row">
            <span>Edge buffer</span>
            <select value={this.state.edge_buffer} onChange={this.handle_edge_buffer}>
              {EDGE_BUFFERS.map((buffer) => <option key={buffer} value={buffer}>{buffer}</option>)}
            </select>
          </label>
          <label className="preference_row">
            <span>Top / front</span>
            <select value={this.state.cube_oreintation} onChange={this.handle_cube_oreintation}>
              {ORIENTATIONS.map((orientation) => (
                <option key={orientation} value={orientation}>{orientation.replace("-", " / ")}</option>
              ))}
            </select>
          </label>
        </section>
      </div>
    );
  };
  render() {
    const showEmbedded = this.props.embedded === true;
    const settingsBody = (
      <div style={{ fontFamily: "Rubik" }}>
        <div className="setting_collapse_menu">
          <Tabs defaultActiveKey="first">
            <Tab eventKey="first" title="General">
              <SettingGeneral
                handle_reset_setting={this.handle_reset_setting}
                handle_save_setting={this.handle_save_setting}
                id={this.props.id}
                onChange_cubedb={this.handle_cubedb_txt}
                parse_with_letter_pair={this.state.parse_with_letter_pair}
                onChange_move_count={this.handle_move_count_change}
                onChange_apply_letter_pair={
                  this.handle_apply_letter_pairs_change
                }
                onChange_corner_buffer={this.handle_corner_buffer}
                onChange_edge_buffer={this.handle_edge_buffer}
                onChange_cube_oreintation={this.handle_cube_oreintation}
                onChange_scramble_type={this.handle_scramble_type}
                edge_buffer={this.state.edge_buffer}
                corner_buffer={this.state.corner_buffer}
                cube_oreintation={this.state.corner_buffer}
                scramble_type={this.props.scramble_type}
                cur_setting={this.props.cur_setting}
              />
            </Tab>
            <Tab eventKey="second" title="letter scheme">
              <SettingLetterScheme
                letter_pair_dict={this.state.letter_pair_dict}
                onChange_letter_pair_dict={this.handle_letter_pair_dict}
              />
            </Tab>
          </Tabs>
        </div>
      </div>
    );

    if (showEmbedded) {
      return this.render_embedded_settings();
    }

    return (
      <React.Fragment>
        <button
          className="setting_btn btn btn-primary m-1"
          onClick={() => this.setState({ open: !this.state.open })}
          aria-controls="example-collapse-text"
          aria-expanded={this.state.open}
        >
          Settings
          <div className="primary">{this.state.setting_save_statue}</div>
        </button>
        <div className="text-black">
          <Collapse in={this.state.open}>
            {settingsBody}
          </Collapse>{" "}
        </div>
      </React.Fragment>
    );
  }
}

export default Setting;
